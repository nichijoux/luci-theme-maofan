-- Lua 5.1 initializes arg only for a script. Keep the PID watched by maofan-run.
local ok, n = pcall(require, "nixio")
if not ok or not n.setsid or not n.exec then os.exit(127) end
if not n.setsid() then os.exit(126) end
local _, errno = n.exec(arg[1], unpack(arg, 2))
os.exit(errno == 2 and 127 or 126)
