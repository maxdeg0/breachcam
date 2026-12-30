import os, time, json, math, subprocess, urllib.request, shutil, wave, struct, random
from playwright.sync_api import sync_playwright

PORT = 3116
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/tmp/breachcam_clip_3116.db"
OUT_MP4 = "/workspace/bodycam_fps/recordings/breachcam_2client_match_1080p.mp4"
FRAMES_DIR = "/tmp/bc_clip_frames"
SHOTS = "/workspace/bodycam_fps/shots"

os.makedirs("/workspace/bodycam_fps/recordings", exist_ok=True)
os.makedirs(SHOTS, exist_ok=True)
if os.path.exists(FRAMES_DIR):
    shutil.rmtree(FRAMES_DIR)
os.makedirs(FRAMES_DIR, exist_ok=True)
if os.path.exists(DB_PATH):
    os.remove(DB_PATH)

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH
env["ENEMY_DAMAGE_SCALE"] = "0"

srv = subprocess.Popen(
    ["node", "dist/server/server/index.js"],
    cwd="/workspace/bodycam_fps",
    env=env,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
)

ghost_js = f"""
import WebSocket from 'ws';
const ws = new WebSocket('ws://127.0.0.1:{PORT}/ws');
let inMatch = false;
let x = 0.45, z = 10.6, yaw = 0.08, seq = 0, step = 0;
ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', username: 'GHOST' }})));
ws.on('message', (d) => {{
  const m = JSON.parse(d.toString());
  if (m.t === 'welcome') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'LIVE1' }})), 250);
  }} else if (m.t === 'error' && m.code === 'ROOM_NOT_FOUND') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'LIVE1' }})), 300);
  }} else if (m.t === 'match_start') {{
    inMatch = true;
  }}
}});
setInterval(() => {{
  if (!inMatch || ws.readyState !== 1) return;
  step++;
  if (z > 2.2) {{ z -= 0.08; x = 0.45 - 0.12 * Math.sin(step * 0.08); yaw = 0.05; }}
  else if (z > -8.6) {{ z -= 0.07; x = 0.35; yaw = 0.02; }}
  else {{ yaw = 2.9; }}
  ws.send(JSON.stringify({{ t: 'state', seq: ++seq, x, y: 0, z, yaw, pitch: -0.02, flags: 1 }}));
}}, 80);
"""

def wait_health():
    for _ in range(60):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("Server did not become healthy")

frame_idx = 0
fire_times = []
FPS = 6  # 6 fps real WebGL captures -> ~210 frames = 35 seconds!

def snap_frame(page, repeat=1):
    global frame_idx
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
    buf = page.screenshot(type="jpeg", quality=88)
    for _ in range(repeat):
        with open(f"{FRAMES_DIR}/f_{frame_idx:05d}.jpg", "wb") as f:
            f.write(buf)
        frame_idx += 1

def move_smooth(page, tx, tz, tyaw, tpitch, steps=10, sway=0.012):
    cur = page.evaluate("() => [window.__breachcam.game.pos.x, window.__breachcam.game.pos.z, window.__breachcam.game.yaw, window.__breachcam.game.pitch]")
    cx, cz, cyaw, cpitch = cur
    dyaw = (tyaw - cyaw + math.pi) % (2 * math.pi) - math.pi
    for i in range(1, steps + 1):
        u = i / steps
        nx = cx + (tx - cx) * u
        nz = cz + (tz - cz) * u
        ny = cyaw + dyaw * u + math.sin(i * 0.8) * sway
        np_ = cpitch + (tpitch - cpitch) * u + math.cos(i * 1.0) * (sway * 0.4)
        page.evaluate("""([x, z, yaw, pitch]) => {
            const g = window.__breachcam.game;
            g.pos.set(x, 0, z);
            g.yaw = yaw; g.pitch = pitch;
            if (g.turnVel) g.turnVel.set(0, 0);
            g.prevYaw = yaw; g.prevPitch = pitch;
        }""", [nx, nz, ny, np_])
        snap_frame(page, 1)

def aim_at(page, ex, ez, pitch=0.01, steps=4):
    cur = page.evaluate("() => [window.__breachcam.game.pos.x, window.__breachcam.game.pos.z, window.__breachcam.game.yaw, window.__breachcam.game.pitch]")
    cx, cz, cyaw, cpitch = cur
    tyaw = math.atan2(-(ex - cx), -(ez - cz))
    dyaw = (tyaw - cyaw + math.pi) % (2 * math.pi) - math.pi
    for i in range(1, steps + 1):
        u = i / steps
        ny = cyaw + dyaw * u
        np_ = cpitch + (pitch - cpitch) * u
        page.evaluate("""([yaw, pitch]) => {
            const g = window.__breachcam.game;
            g.yaw = yaw; g.pitch = pitch;
            if (g.turnVel) g.turnVel.set(0, 0);
            g.prevYaw = yaw; g.prevPitch = pitch;
        }""", [ny, np_])
        snap_frame(page, 1)

ghost = None
try:
    wait_health()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/opt/google/chrome/chrome",
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--ignore-gpu-blocklist",
                "--no-sandbox",
                "--disable-dev-shm-usage",
            ],
        )
        ctx = browser.new_context(viewport={"width": 960, "height": 540})
        page = ctx.new_page()

        room = "LIVE1"
        page.goto(f"{BASE}/?callsign=VIPER&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        for _ in range(50):
            if page.evaluate("() => window.__breachcam?.game?.roomCode") == room:
                break
            time.sleep(0.2)

        ghost = subprocess.Popen(["node", "--input-type=module", "-e", ghost_js], cwd="/workspace/bodycam_fps")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.opCount") == 2:
                break
            time.sleep(0.2)

        time.sleep(4.0)
        # 1. Lobby screen (2.5s = 15 frames)
        snap_frame(page, 15)

        page.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                break
            time.sleep(0.2)
        time.sleep(1.5)

        # 2. Entry corridor advance behind GHOST (~5s = 30 frames)
        move_smooth(page, 0.0, 9.2, 0.02, -0.02, steps=10)
        move_smooth(page, 0.0, 4.2, -0.03, -0.01, steps=10)
        move_smooth(page, 0.0, 0.0, 0.04, -0.02, steps=10)

        # 3. Quick peek into living room (~2.5s = 15 frames)
        move_smooth(page, -3.6, -0.3, 0.14, -0.04, steps=10)
        snap_frame(page, 5)

        # 4. Push to warehouse doorway (~4.5s = 27 frames)
        move_smooth(page, 0.25, -0.4, 0.0, 0.0, steps=9)
        move_smooth(page, 0.25, -7.2, 0.04, 0.01, steps=14)
        snap_frame(page, 4)

        # 5. Breach into warehouse & engage Tripo tactical enemies (~9s = ~54 frames)
        move_smooth(page, 0.25, -9.8, 0.02, 0.02, steps=8)
        for engage_round in range(2):
            e_info = page.evaluate("""() => {
                const g = window.__breachcam.game;
                let best = null, bestD = 999;
                for (const [id, tr] of g.remote.enemies) {
                    if (!tr.samples.length) continue;
                    const s = tr.samples[tr.samples.length - 1];
                    if (s.a === 3 || s.z > -7.5) continue;
                    const d = Math.hypot(s.x - g.pos.x, s.z - g.pos.z);
                    if (d < bestD) { bestD = d; best = { id, x: s.x, z: s.z, d }; }
                }
                return best;
            }""")
            print("ENGAGE:", e_info, flush=True)
            if not e_info:
                break
            aim_at(page, e_info["x"], e_info["z"], pitch=0.01, steps=4)
            for shot in range(5):
                live = page.evaluate("""(eid) => {
                    const g = window.__breachcam.game;
                    const tr = g.remote.enemies.get(eid);
                    if (!tr || !tr.samples.length) return null;
                    const s = tr.samples[tr.samples.length - 1];
                    return { x: s.x, z: s.z, a: s.a };
                }""", e_info["id"])
                if not live or live["a"] == 3:
                    break
                aim_at(page, live["x"], live["z"], pitch=0.01, steps=1)
                fire_times.append(frame_idx / FPS)
                page.evaluate("() => window.__breachcam.game.fire()")
                snap_frame(page, 2)
                time.sleep(0.15)
                snap_frame(page, 1)
            snap_frame(page, 4)

        # Pan across shipping containers, shelves, sandbags (~3.5s = 20 frames)
        move_smooth(page, -1.0, -11.5, 0.55, 0.03, steps=10)
        move_smooth(page, -0.4, -13.5, -0.35, 0.01, steps=10)

        # 6. Approach Tripo civilian hostage & rescue (~6s = 36 frames)
        h_pos = page.evaluate("() => window.__breachcam.game.map.hostage")
        hx, hz = h_pos["pos"][0], h_pos["pos"][2]
        tx, tz = hx + 0.1, hz + 1.4
        tyaw = math.atan2(-(hx - tx), -(hz - tz))
        move_smooth(page, tx, tz, tyaw, -0.15, steps=12)
        snap_frame(page, 4)
        page.screenshot(path=f"{SHOTS}/tripo_07_hostage_rescue.png")

        # Hold E / send rescue pulse to complete hostage extraction
        page.keyboard.down("KeyE")
        for _ in range(18):
            snap_frame(page, 1)
            time.sleep(0.15)
            mode = page.evaluate("() => window.__breachcam?.game?.mode")
            if mode != "match":
                break
        page.keyboard.up("KeyE")
        snap_frame(page, 8)

        # 7. Show updated Leaderboard (~4s = 24 frames)
        page.evaluate("""() => {
            const lb = document.querySelector('#btn-leaderboard, [data-tab="leaderboard"]');
            if (lb) lb.click();
        }""")
        page.keyboard.down("Tab")
        snap_frame(page, 24)
        page.screenshot(path=f"{SHOTS}/tripo_08_leaderboard.png")
        page.keyboard.up("Tab")

        with urllib.request.urlopen(f"{BASE}/api/leaderboard", timeout=3) as r:
            print("FINAL LEADERBOARD:", r.read().decode(), flush=True)

        print("TOTAL FRAMES:", frame_idx, "DURATION SEC:", round(frame_idx / FPS, 2), "FIRE EVENTS:", len(fire_times), flush=True)
        browser.close()
finally:
    if ghost:
        ghost.terminate()
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()

dur = max(30.0, frame_idx / FPS)
wav_path = "/tmp/bc_clip_audio.wav"
sr = 44100
n_samples = int(dur * sr)
samples = [0.0] * n_samples
for i in range(n_samples):
    t = i / sr
    samples[i] = 0.012 * math.sin(2 * math.pi * 58 * t) + 0.006 * math.sin(2 * math.pi * 116 * t) + (random.random() * 2.0 - 1.0) * 0.008

for ft in fire_times:
    s0 = int(ft * sr)
    shot_len = int(0.18 * sr)
    for j in range(shot_len):
        idx = s0 + j
        if idx >= n_samples:
            break
        u = j / sr
        env_ = math.exp(-u * 32.0)
        crack = (random.random() * 2.0 - 1.0) * 0.55 * env_
        thump = math.sin(2 * math.pi * (140 * math.exp(-u * 18.0)) * u) * 0.35 * math.exp(-u * 22.0)
        samples[idx] = max(-0.95, min(0.95, samples[idx] + crack + thump))

with wave.open(wav_path, "wb") as wf:
    wf.setnchannels(1)
    wf.setsampwidth(2)
    wf.setframerate(sr)
    wf.writeframes(struct.pack("<" + "h" * n_samples, *[int(s * 32767) for s in samples]))

cmd = [
    "ffmpeg", "-y",
    "-framerate", str(FPS),
    "-i", f"{FRAMES_DIR}/f_%05d.jpg",
    "-i", wav_path,
    "-vf", "scale=1920:1080:flags=lanczos,fps=30",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
    "-shortest",
    OUT_MP4,
]
subprocess.run(cmd, check=True)
print("ENCODED:", OUT_MP4, "SIZE:", os.path.getsize(OUT_MP4), flush=True)
