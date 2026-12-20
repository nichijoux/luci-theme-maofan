"""Optional Linux integration test. All network operations use fresh user/net namespaces.

Run python3 tests/stun_netns.py with cc, ip, nft and iptables. Set MAOFAN_NIXIO=1
to exercise the Lua fallback too (requires lua5.1 with the nixio module).
MAOFAN_STUN_BIN and MAOFAN_STUN_LIB may point to a prebuilt binary and extracted
usr/share/maofan directory respectively.
"""
import json
import os
from pathlib import Path
import select
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
LIB = Path(os.environ.get('MAOFAN_STUN_LIB', ROOT / 'packages/maofan-data/root/usr/share/maofan')).resolve()
SRC = ROOT / 'packages/maofan-stun/src/maofan-stun.c'
CLIENT, SERVER, OTHER = '127.0.0.1', '127.0.0.2', '127.0.0.3'
TAG = 'maofan-stun-tmp-'
LUA = '''
local n = require "nixio"
package.loaded["nixio.fs"] = n.fs
local common = require "common"
common.uci_cursor = function() return { get = function(_, _, _, key)
    if key == "stun_host" then return "127.0.0.2" end
    if key == "stun_port" then return os.getenv("TEST_PORT") end
end } end
common.writefile_atomic = function() return true end
common.fs_access = function(path) return path:match("^/proc/") and n.fs.access(path) end
local w = { name = "wan", up = true, ip = "127.0.0.1", device = "lo" }
require("wan").discover_wans = function() return { wans = {w}, primary = w } end
dofile("stun.lua")
'''


def command(*args):
    return subprocess.check_output(args, text=True, timeout=5)


def attr(kind, ip, port):
    return struct.pack('!HHHH4s', kind, 8, 1, port, socket.inet_aton(ip))


def udp(ip, port=0):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((ip, port))
    return sock


def exercise(binary, backend, case, lua=False):
    primary, other = udp(SERVER), udp(OTHER)
    port, alt = primary.getsockname()[1], other.getsockname()[1]
    while port == alt:
        other.close()
        other = udp(OTHER)
        alt = other.getsockname()[1]
    same_ip = udp(SERVER, alt)
    unexpected = udp('127.0.0.4', alt)
    nft = backend == 'fw4'
    chain = 'input_wan_rule' if backend == 'fw3' else 'INPUT'

    def rules():
        if nft:
            return command('nft', '-a', 'list', 'chain', 'inet', 'fw4', 'input')
        return command('iptables', '-S')

    def block_alt(dport):
        # Model a firewall which allows the two mapping exchanges and
        # rejects replies from a different endpoint on filtering socket B.
        if nft:
            command('nft', 'add', 'rule', 'inet', 'fw4', 'input', 'ip', 'daddr', CLIENT,
                    'udp', 'sport', str(alt), 'udp', 'dport', str(dport), 'drop')
        else:
            command('iptables', '-A', 'INPUT', '-d', CLIENT, '-p', 'udp',
                    '--sport', str(alt), '--dport', str(dport), '-j', 'DROP')

    args = [binary, '-h', SERVER, '-p', str(port), '-i', 'lo', '-b', CLIENT, '-t', '300']
    if lua:
        args = ['lua5.1', '-e', LUA]
    env = dict(os.environ, TEST_PORT=str(port), LUA_PATH=str(LIB / '?.lua') + ';;')
    filtering = False
    mapping_port = probe_port = None
    before = rules()
    with subprocess.Popen(args, env=env, cwd=LIB, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          start_new_session=True, text=True) as proc:
        try:
            deadline = time.monotonic() + 18
            while proc.poll() is None:
                assert time.monotonic() < deadline, 'STUN fixture timed out'
                for sock in select.select([primary, other], [], [], 0.05)[0]:
                    packet, peer = sock.recvfrom(2048)
                    assert peer[0] == CLIENT
                    change = packet[27] if len(packet) == 28 else 0
                    if not change:
                        assert TAG not in rules(), 'premature filtering rule'
                        if mapping_port is None:
                            mapping_port = peer[1]
                        elif sock is primary:
                            probe_port = peer[1]
                            assert probe_port != mapping_port
                            block_alt(probe_port)
                            before = rules()
                    else:
                        filtering = True
                        assert peer[1] == probe_port
                        tagged = [line for line in rules().splitlines() if TAG in line]
                        assert len(tagged) == (1 if nft else 2), tagged
                        for line in tagged:
                            assert f'{TAG}{proc.pid}-{probe_port}' in line, line
                            assert f'dport {probe_port}' in line and f'sport {alt}' in line, line
                            assert CLIENT in line and 'lo' in line
                            if nft:
                                assert SERVER in line and OTHER in line
                            else:
                                assert line.startswith('-A ' + chain + ' ')
                        if isinstance(case, signal.Signals):
                            if case == signal.SIGTERM:
                                os.killpg(proc.pid, case)
                            else:
                                proc.send_signal(case)
                            break
                    mapped_ip = CLIENT if case == 'open' else '203.0.113.9'
                    mapped_port = peer[1] + (1 if case == 'symmetric' and sock is other else 0)
                    attrs = attr(1, mapped_ip, mapped_port) + attr(0x802c, OTHER, alt)
                    response = struct.pack('!HH', 0x101, len(attrs)) + packet[4:20] + attrs
                    if change == 0:
                        sock.sendto(response, peer)
                    elif change == 6:
                        # Even a matching transaction from a third source must be blocked.
                        unexpected.sendto(response, peer)
                        if case == 'full-cone':
                            other.sendto(response, peer)
                    elif change == 2 and case == 'restricted':
                        same_ip.sendto(response, peer)
            out, err = proc.communicate(timeout=5)
            if not isinstance(case, signal.Signals):
                assert proc.returncode == 0, (out, err)
                assert json.loads(out)['type'] == case, (out, err)
            else:
                assert proc.returncode != 0
            assert filtering == (case not in ('open', 'symmetric'))
            assert rules() == before, 'rule leaked or unrelated rule removed: ' + rules()
        finally:
            if proc.poll() is None:
                proc.kill()
            for sock in (primary, other, same_ip, unexpected):
                sock.close()
    print('PASS', 'Lua' if lua else 'C', backend, getattr(case, 'name', case), flush=True)


def recovery(backend):
    """Reap a stale rule but preserve an active owner and a similar user comment."""
    stale, live = TAG + '99999999-44321', TAG + str(os.getpid()) + '-44321'
    foreign = 'user-' + stale
    for tag in (stale, live, foreign):
        if backend == 'fw4':
            command('nft', 'insert', 'rule', 'inet', 'fw4', 'input', 'iifname', '"lo"',
                    'ip', 'daddr', CLIENT, 'ip', 'saddr', SERVER, 'udp', 'sport', '3479',
                    'udp', 'dport', '44321', 'accept', 'comment', '"' + tag + '"')
        else:
            chain = 'input_wan_rule' if backend == 'fw3' else 'INPUT'
            command('iptables', '-I', chain, '-i', 'lo', '-d', CLIENT, '-s', SERVER, '-p', 'udp',
                    '--sport', '3479', '--dport', '44321', '-m', 'comment', '--comment', tag, '-j', 'ACCEPT')
    command('lua5.1', str(LIB / 'stun_firewall.lua'), 'cleanup')
    state = command('nft', '-a', 'list', 'chain', 'inet', 'fw4', 'input') if backend == 'fw4' else command('iptables', '-S')
    assert live in state and foreign in state and state.count(stale) == 1, state
    print('PASS', 'recovery', backend, flush=True)


def isolated(binary, backend):
    command('ip', 'link', 'set', 'lo', 'up')
    if backend == 'fw4':
        command('nft', 'add', 'table', 'inet', 'fw4')
        command('nft', 'add', 'chain', 'inet', 'fw4', 'input',
                '{ type filter hook input priority 0; policy accept; }')
    elif backend == 'fw3':
        command('iptables', '-N', 'input_wan_rule')
        command('iptables', '-A', 'INPUT', '-i', 'lo', '-j', 'input_wan_rule')
    for case in ['open', 'symmetric', 'full-cone', 'restricted', 'port-restricted',
                 signal.SIGTERM, signal.SIGKILL, signal.SIGALRM]:
        exercise(binary, backend, case)
    if os.environ.get('MAOFAN_NIXIO') == '1':
        for case in ['open', 'symmetric', 'full-cone', 'restricted', 'port-restricted', signal.SIGTERM, signal.SIGKILL]:
            exercise(binary, backend, case, True)
        recovery(backend)


def main():
    ns = os.readlink('/proc/self/ns/net')
    if len(sys.argv) == 5 and sys.argv[1] == '--isolated':
        if sys.argv[2] == ns or socket.if_nameindex() != [(1, 'lo')]:
            raise RuntimeError('Refusing to run outside a fresh network namespace')
        isolated(sys.argv[3], sys.argv[4])
        return
    with tempfile.TemporaryDirectory(prefix='maofan-stun-') as tmp:
        binary = os.environ.get('MAOFAN_STUN_BIN')
        if not binary:
            binary = os.path.join(tmp, 'maofan-stun')
            command('cc', '-Wall', '-Wextra', '-Werror', '-O2', str(SRC), '-o', binary)
        binary = str(Path(binary).resolve(strict=True))
        for backend in ('fw4', 'fw3', 'INPUT'):
            env = dict(os.environ, XTABLES_LOCKFILE=os.path.join(tmp, 'xtables.lock'))
            subprocess.run(['unshare', '-Urn', sys.executable, __file__, '--isolated', ns, binary, backend],
                           env=env, timeout=90, check=True)


if __name__ == '__main__':
    main()
