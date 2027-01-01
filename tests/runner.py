"""Exercise the packaged runner in a temporary Linux filesystem with Lua 5.1."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1] / 'packages/maofan-data/root/usr'
LUA = shutil.which('lua5.1')
assert LUA and shutil.which('setsid')


def exercise(work):
    tools = work / 'bin'
    tools.mkdir()
    for cmd in ('mkdir', 'rm', 'rmdir', 'sleep', 'head', 'mv', 'date', 'mktemp'):
        (tools / cmd).symlink_to(shutil.which(cmd))
    env = dict(os.environ, PATH=str(tools), LUA_PATH=str(work / '?.lua'))
    for src, name in [('libexec/maofan-run', 'run'), ('libexec/rpcd/maofan', 'rpc')]:
        code = (ROOT / src).read_text().replace('/tmp/maofan-', f'{work}/maofan-')
        code = code.replace('/usr/share/maofan/', f'{work}/').replace('/usr/bin/lua', LUA)
        code = code.replace('/usr/sbin/nlbw', f'{work}/nlbw').replace('/usr/libexec/maofan-run', f'{work}/run')
        (work / name).write_text(code.replace('limit=60;', 'limit=1;'))
        (work / name).chmod(0o755)
    shutil.copy(ROOT / 'share/maofan/setsid.lua', work)
    (work / 'stun_firewall.lua').write_text('assert(arg[1]=="cleanup"); io.open("clean","w"):close()')
    (work / 'stun.lua').write_text('print("probe")')
    (work / 'self_update.lua').write_text('assert(arg[1]=="run"); print("update")')
    (work / 'nlbw').write_text('#!/bin/sh\n[ "$1 $2" = "-c json" ] && echo usage\n')
    (work / 'nlbw').chmod(0o755)
    # Simulate the nixio boundary to assert the executable and argv separately.
    (work / 'nixio.lua').write_text('''
        local isolated = false
        return {
          setsid = function() isolated = true; return 1 end,
          exec = function(path, file, extra, ...)
            assert(isolated and select("#", ...) == 0)
            if path:match("/nlbw$") then
              assert(file == "-c" and extra == "json"); print("usage")
            else
              assert(path == _G.arg[-1])
              _G.arg = { [0] = file, extra }; dofile(file)
            end
            os.exit(0)
          end
        }
    ''')

    def run(*args, rc=0):
        proc = subprocess.run([str(work / 'run'), *args], cwd=work, env=env,
                              capture_output=True, timeout=7, text=True)
        assert proc.returncode == rc, (proc.returncode, proc.stderr)
        assert not (work / f'maofan-{args[-1]}.lock').exists()
        return proc.stdout.strip()

    for native in (False, True):
        if native:
            (tools / 'setsid').symlink_to(shutil.which('setsid'))
        assert run('accounting') == 'usage'
        assert run('--locked', 'update') == 'update'
        assert run('--locked', 'nat') == 'probe'
        assert (work / 'clean').exists()
        (work / 'clean').unlink()
        run('--locked', 'wallpapers', rc=127)
        assert '127 dependency' in (work / 'maofan-wallpapers.log').read_text()
    (work / 'stun.lua').write_text('os.execute("sleep 10"); os.exit(0)')
    run('--locked', 'nat', rc=124)
    assert '124 timeout' in (work / 'maofan-nat.log').read_text()
    (tools / 'setsid').unlink()
    (work / 'nixio.lua').write_text('return { setsid = function() return nil end, exec = function() end }')
    for _ in range(9):
        run('--locked', 'nat', rc=126)
    log = work / 'maofan-nat.log'
    assert len(log.read_text().splitlines()) == 8 and log.stat().st_size < 512
    (work / 'nixio.lua').unlink()
    result = subprocess.check_output([str(work / 'rpc'), 'call', 'nat_start'], cwd=work, env=env)
    assert json.loads(result) == {'queued': True}
    for _ in range(100):
        if not (work / 'maofan-nat.lock').exists():
            break
        time.sleep(.025)
    assert not (work / 'maofan-nat.lock').exists()
    assert log.read_text().splitlines()[0].endswith('127 dependency')


with tempfile.TemporaryDirectory() as directory:
    exercise(Path(directory))
print('Lua 5.1 runner, system setsid, timeout, lock cleanup and background status passed')
