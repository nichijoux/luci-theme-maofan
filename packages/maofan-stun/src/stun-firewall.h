/* Temporary RFC 5780 filtering rules for OpenWrt fw4 and fw3.
 * The guardian owns the rules and keeps socket B bound until teardown.
 * Its control socket reaches EOF even on a deadline, signal or parent crash.
 * No firewall commands or stdio calls are made inside a signal handler. */
#pragma once

struct pinhole {
	int fd;
	pid_t pid;
	int active;
};

struct filter_rule {
	const char *dev, *local;
	char ip[2][INET_ADDRSTRLEN], dport[6], sport[6], tag[64];
};

static int wait_command(pid_t pid) {
	int status;
	while (waitpid(pid, &status, 0) < 0)
		if (errno != EINTR) return 0;
	return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

/* Run fixed argv vectors. When listing fw4, only return the handle with our
 * exact tag, even if a firewall reload changed handles during the test. */
static int fw_command(const char *const args[], const char *tag, char handle[24]) {
	int pipes[2];
	if (tag && pipe(pipes) != 0) return 0;
	pid_t pid = fork();
	if (pid == 0) {
		int nullfd = open("/dev/null", O_RDWR);
		if (nullfd < 0) _exit(127);
		dup2(nullfd, STDIN_FILENO);
		dup2(nullfd, STDERR_FILENO);
		dup2(tag ? pipes[1] : nullfd, STDOUT_FILENO);
		if (tag) { close(pipes[0]); close(pipes[1]); }
		if (nullfd > STDERR_FILENO) close(nullfd);
		alarm(2);
		execvp(args[0], (char *const *)args);
		_exit(127);
	}
	if (tag) {
		close(pipes[1]);
		FILE *stream = fdopen(pipes[0], "r");
		if (stream) {
			char line[1024], marker[96];
			snprintf(marker, sizeof(marker), "comment \"%s\"", tag);
			while (fgets(line, sizeof(line), stream)) {
				char *hit = strstr(line, marker);
				if (hit) sscanf(hit + strlen(marker), " # handle %23[0-9]", handle);
			}
			fclose(stream);
		} else close(pipes[0]);
	}
	return pid > 0 && wait_command(pid);
}

static int nft_insert(const struct filter_rule *rule) {
	char dev[40], tag[68];
	snprintf(dev, sizeof(dev), "\"%s\"", rule->dev);
	snprintf(tag, sizeof(tag), "\"%s\"", rule->tag);
	const char *args[] = {
		"nft", "insert", "rule", "inet", "fw4", "input",
		"iifname", dev, "ip", "daddr", rule->local,
		"ip", "saddr", "{", rule->ip[0], ",", rule->ip[1], "}",
		"udp", "sport", rule->sport, "udp", "dport", rule->dport,
		"accept", "comment", tag, NULL
	};
	return fw_command(args, NULL, NULL);
}

static void nft_remove(const struct filter_rule *rule) {
	const char *list[] = { "nft", "-a", "list", "chain", "inet", "fw4", "input", NULL };
	for (int attempt = 0; attempt < 2; ++attempt) {
		char handle[24] = "";
		if (!fw_command(list, rule->tag, handle)) continue;
		if (!handle[0]) return;
		const char *del[] = { "nft", "delete", "rule", "inet", "fw4", "input", "handle", handle, NULL };
		if (fw_command(del, NULL, NULL)) return;
	}
}

static int ipt_rule(const struct filter_rule *rule, const char *chain, const char *op, int src) {
	const char *args[] = {
		"iptables", "-w", "1", op, chain, "-i", rule->dev, "-d", rule->local,
		"-s", rule->ip[src], "-p", "udp", "--sport", rule->sport, "--dport", rule->dport,
		"-m", "comment", "--comment", rule->tag, "-j", "ACCEPT", NULL
	};
	return fw_command(args, NULL, NULL);
}

static void guard_rules(int fd, const struct filter_rule *rule) {
	/* Group termination must not interrupt teardown. The parent's socket
	 * closes on exit. A bounded wait also covers inherited descriptors. */
	signal(SIGTERM, SIG_IGN);
	signal(SIGINT, SIG_IGN);
	signal(SIGHUP, SIG_IGN);
	const char *chain = NULL;
	int nft = nft_insert(rule);
	if (!nft) {
		const char *chains[] = { "input_wan_rule", "INPUT" };
		for (int i = 0; i < 2; ++i) {
			if (ipt_rule(rule, chains[i], "-I", 0)) {
				if (ipt_rule(rule, chains[i], "-I", 1)) {
					chain = chains[i];
					break;
				}
				ipt_rule(rule, chains[i], "-D", 0);
			}
		}
	}
	char active = nft || chain;
	if (send(fd, &active, 1, MSG_NOSIGNAL) == 1 && active) {
		struct pollfd pfd = { .fd = fd, .events = POLLIN };
		poll(&pfd, 1, bounded_wait(25000));
	}
	if (nft) nft_remove(rule);
	if (chain) {
		for (int i = 0; i < 2; ++i)
			if (!ipt_rule(rule, chain, "-D", i)) ipt_rule(rule, chain, "-D", i);
	}
	close(fd);
	_exit(0);
}

static struct pinhole pinhole_open(const char *dev, const char *local, uint16_t port,
                                  uint32_t server, addr4_t other) {
	struct pinhole pin = { -1, -1, 0 };
	struct in_addr address;
	if (!dev || !*dev || strlen(dev) > 32 ||
	    strspn(dev, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:-") != strlen(dev) ||
	    !local || inet_pton(AF_INET, local, &address) != 1 || address.s_addr == INADDR_ANY ||
	    port < 1024 || !server || !other.valid || !other.ip || !other.port || server == other.ip)
		return pin;
	struct filter_rule rule = { .dev = dev, .local = local };
	if (!inet_ntop(AF_INET, &server, rule.ip[0], sizeof(rule.ip[0])) ||
	    !inet_ntop(AF_INET, &other.ip, rule.ip[1], sizeof(rule.ip[1]))) return pin;
	snprintf(rule.sport, sizeof(rule.sport), "%u", (unsigned)other.port);
	snprintf(rule.dport, sizeof(rule.dport), "%u", (unsigned)port);
	snprintf(rule.tag, sizeof(rule.tag), "maofan-stun-tmp-%ld-%u", (long)getpid(), (unsigned)port);
	int pair[2];
	if (socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, pair) < 0) return pin;
	pin.pid = fork();
	if (pin.pid == 0) {
		close(pair[0]);
		guard_rules(pair[1], &rule);
	}
	close(pair[1]);
	if (pin.pid < 0) {
		close(pair[0]);
		return pin;
	}
	pin.fd = pair[0];
	char active;
	pin.active = recv(pin.fd, &active, 1, 0) == 1 && active;
	return pin;
}

static void pinhole_close(struct pinhole pin) {
	if (pin.fd >= 0) close(pin.fd);
	if (pin.pid > 0) wait_command(pin.pid);
}
