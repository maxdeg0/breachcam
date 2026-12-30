#!/usr/bin/env python3
"""Supervise the production game server and its Cloudflare quick tunnel."""
import fcntl, os, re, signal, subprocess, sys, threading, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUN = ROOT / ".runtime"
RUN.mkdir(exist_ok=True)
PORT = 3090

lock = open(RUN / "host.lock", "w")
try:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit("BREACHCAM supervisor is already running")

(RUN / "supervisor.pid").write_text(str(os.getpid()))
stop = threading.Event()
children = {}

# Pass only the basic environment needed to run the public service.
env = {k: os.environ[k] for k in ("PATH", "HOME", "USER", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
env.update({
    "PATH": "/usr/local/bin:/home/box/.local/bin:/usr/bin:/bin:" + env.get("PATH", ""),
    "PORT": str(PORT),
    "HOST": "127.0.0.1",
    "BREACHCAM_DB": str(ROOT / "data" / "breachcam.db"),
    "NODE_ENV": "production",
})

CLOUDFLARED = next((p for p in ("/home/box/.local/bin/cloudflared", "/usr/local/bin/cloudflared", "/usr/bin/cloudflared") if os.path.exists(p)), "cloudflared")
commands = {
    "server": ["/usr/local/bin/node", "dist/server/server/index.js"],
    "tunnel": [CLOUDFLARED, "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", f"http://127.0.0.1:{PORT}"],
}

def supervise(name):
    log_path = RUN / f"{name}.log"
    while not stop.is_set():
        if name == "tunnel":
            (RUN / "public_url.txt").unlink(missing_ok=True)
        if log_path.exists() and log_path.stat().st_size > 10_000_000:
            log_path.replace(RUN / f"{name}.log.1")
        with open(log_path, "a", buffering=1) as log:
            log.write(f"\n--- starting {name} at {time.strftime('%Y-%m-%d %H:%M:%S')} ---\n")
            try:
                p = subprocess.Popen(commands[name], cwd=ROOT, env=env, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, bufsize=1, start_new_session=True)
                children[name] = p
                for line in p.stdout:
                    log.write(line)
                    if name == "tunnel":
                        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
                        if m:
                            (RUN / "public_url.txt").write_text(m.group(0) + "\n")
                code = p.wait()
                log.write(f"--- {name} exited with {code} ---\n")
            except Exception as e:
                log.write(f"--- {name} failed: {e} ---\n")
        if not stop.is_set():
            stop.wait(2)

def shutdown(*_):
    stop.set()

signal.signal(signal.SIGTERM, shutdown)
signal.signal(signal.SIGINT, shutdown)

threads = []
for name in commands:
    t = threading.Thread(target=supervise, args=(name,), daemon=True)
    t.start()
    threads.append(t)
    if name == "server":
        time.sleep(1)

while not stop.is_set():
    stop.wait(1)

for p in children.values():
    if p.poll() is None:
        try:
            os.killpg(p.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
deadline = time.time() + 3
for p in children.values():
    try:
        p.wait(timeout=max(0.1, deadline - time.time()))
    except subprocess.TimeoutExpired:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
