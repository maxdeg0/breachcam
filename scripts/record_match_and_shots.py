import os, sys, time, json, math, shutil, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3094
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_match.db"
SHOTS = "/workspace/bodycam_fps/shots"
FRAMES = "/tmp/bc_clip_frames"
MP4_OUT = f"{SHOTS}/breachcam_live_match_1080p.mp4"

os.makedirs(SHOTS, exist_ok=True)
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
if os.path.exists(DB_PATH):
    os.remove(DB_PATH)
if os.path.exists(FRAMES):
    shutil.rmtree(FRAMES)
os.makedirs(FRAMES, exist_ok=True)

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH
env["ENEMY_DAMAGE_SCALE"] = "0.15"

srv = subprocess.Popen(
    ["node", "dist/server/server/index.js"],
    cwd="/workspace/bodycam_fps",
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)

# Real live 2nd operator (GHOST) over WebSocket using exact protocol:
# state: { t: 'state', n, p: [x, 0, z], yaw, pitch, f: 8 } (8 = F_FLASHLIGHT)
# fire:  { t: 'fire', id, o: [x, 1.62, z], d: [dx, dy, dz] }
ghost_js = f"""
import WebSocket from 'ws';
const ws = new WebSocket('ws://127.0.0.1:{PORT}/ws');
let inMatch = false;
let x = 0.9, z = 12.6, yaw = 0, seq = 0, fid = 0;
const waypoints = [
  [0.5, 8.2],
  [0.4, 5.5],
  [0.4, 0.8],
  [0.6, -4.5],
  [0.7, -9.2],
  [1.8, -12.0],
];
let wp = 0;
let holdAtFirst = 90; // pause ~4.5s at z=8.2 facing VIPER so VIPER sees GHOST clearly!
let lastSnap = null;

ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', username: 'GHOST' }})));
ws.on('message', (d) => {{
  const m = JSON.parse(d.toString());
  if (m.t === 'welcome') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'OPS01' }})), 250);
  }} else if (m.t === 'error' && m.code === 'ROOM_NOT_FOUND') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'OPS01' }})), 300);
  }} else if (m.t === 'match_start') {{
    inMatch = true;
  }} else if (m.t === 'snapshot') {{
    lastSnap = m;
  }}
}});

setInterval(() => {{
  if (!inMatch) return;
  if (wp < waypoints.length) {{
    const [tx, tz] = waypoints[wp];
    const dx = tx - x, dz = tz - z;
    const d = Math.hypot(dx, dz);
    if (d < 0.2) {{
      if (wp === 0 && holdAtFirst > 0) {{
        holdAtFirst--;
        yaw = 2.65; // look back toward VIPER with tactical flashlight on!
      }} else {{
        wp++;
      }}
    }} else {{
      const step = Math.min(d, 0.20);
      x += (dx / d) * step;
      z += (dz / d) * step;
      yaw = Math.atan2(-dx, -dz);
    }}
  }}
  ws.send(JSON.stringify({{ t: 'state', n: ++seq, p: [x, 0, z], yaw, pitch: -0.03, f: 8 }}));

  // Fire occasionally at nearby visible hostiles in warehouse
  if (seq % 12 === 0 && lastSnap && z < -6) {{
    const e = (lastSnap.es || []).find(r => r[5] !== 3 && Math.hypot(r[1] - x, r[2] - z) < 12);
    if (e) {{
      const dx = e[1] - x, dz = e[2] - z, d = Math.hypot(dx, dz) || 1;
      ws.send(JSON.stringify({{ t: 'fire', id: ++fid, o: [x, 1.62, z], d: [dx/d, -0.02, dz/d] }}));
    }}
  }}
}}, 50);
"""
ghost = None
frame_idx = 0

def snap_frame(page, repeat=1):
    global frame_idx
    path = f"{FRAMES}/f_{frame_idx:04d}.png"
    page.screenshot(path=path)
    frame_idx += 1
    for _ in range(repeat - 1):
        shutil.copyfile(path, f"{FRAMES}/f_{frame_idx:04d}.png")
        frame_idx += 1
    return path

def wait_health():
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return json.loads(r.read().decode())
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("Server did not become healthy")

def wait_frames(page, n=2):
    page.evaluate(f"() => new Promise(r => {{ let i=0; const f=()=>{{ if(++i>={n}) r(); else requestAnimationFrame(f); }}; requestAnimationFrame(f); }})")

def walk_legally(page, tx, tz, record_every=0, pitch=-0.03):
    """Move VIPER legally via game.pos small steps (within server speed limit) + real net state sync."""
    cur = page.evaluate("() => ({ x: window.__breachcam.game.pos.x, z: window.__breachcam.game.pos.z })")
    x, z = cur["x"], cur["z"]
    dx, dz = tx - x, tz - z
    dist = math.hypot(dx, dz)
    if dist < 0.15:
        return
    yaw = math.atan2(-dx, -dz)
    steps = max(2, int(math.ceil(dist / 0.24)))
    for i in range(1, steps + 1):
        t = i / steps
        nx = x + dx * t
        nz = z + dz * t
        page.evaluate("""([nx, nz, yaw, pitch]) => {
            const g = window.__breachcam.game;
            g.pos.set(nx, 0, nz);
            g.yaw = yaw;
            g.pitch = pitch;
        }""", [nx, nz, yaw, pitch])
        time.sleep(0.055)
        if record_every > 0 and (i % record_every == 0 or i == steps):
            wait_frames(page, 1)
            snap_frame(page, 1)

try:
    health = wait_health()
    print("HEALTH:", health, flush=True)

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
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        room = "OPS01"
        page.goto(f"{BASE}/?callsign=VIPER&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.roomCode") == room:
                break
            time.sleep(0.2)

        ghost = subprocess.Popen(["node", "--input-type=module", "-e", ghost_js], cwd="/workspace/bodycam_fps")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.opCount") == 2:
                break
            time.sleep(0.2)

        # Wait for PBR textures, HDRI, and GLTFs to load
        time.sleep(3.5)
        wait_frames(page, 3)

        # Shot 1: Lobby (2 ops)
        f1 = snap_frame(page, 5)
        shutil.copyfile(f1, f"{SHOTS}/01_lobby.png")
        print("Saved 01_lobby.png", flush=True)

        # Deploy BOTH players!
        page.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(50):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                break
            time.sleep(0.2)
        time.sleep(0.6)
        wait_frames(page, 3)

        # Shot 2: Bodycam corridor with flashlight
        f2 = snap_frame(page, 4)
        shutil.copyfile(f2, f"{SHOTS}/02_bodycam_corridor.png")
        print("Saved 02_bodycam_corridor.png", flush=True)

        # Wait ~1.5s for GHOST to step ahead to z=8.2 and turn toward VIPER, then aim cleanly at GHOST
        time.sleep(1.5)
        b_seen = page.evaluate("""() => {
            const g = window.__breachcam.game;
            const myId = window.__breachcam.net.pid;
            for (const [id, tr] of g.remote.players) {
                if (id === myId || !tr.samples.length) continue;
                const b = tr.samples[tr.samples.length - 1];
                g.yaw = Math.atan2(-(b.x - g.pos.x), -(b.z - g.pos.z));
                g.pitch = -0.04;
                return b;
            }
            return null;
        }""")
        print("Remote GHOST seen by VIPER:", b_seen, flush=True)
        # Settle motion blur over 3 frames so the still is crisp!
        wait_frames(page, 3)
        f3 = snap_frame(page, 5)
        shutil.copyfile(f3, f"{SHOTS}/03_second_player.png")
        print("Saved 03_second_player.png", flush=True)

        # Walk down corridor behind GHOST into hallway
        walk_legally(page, -0.3, 6.5, record_every=5)
        walk_legally(page, -0.2, 0.5, record_every=5)

        # Peek into Living Room doorway (ref_15.jpg angle!)
        walk_legally(page, -3.9, 0.1, record_every=6)
        page.evaluate("() => { const g = window.__breachcam.game; g.yaw = 0.22; g.pitch = -0.08; }")
        wait_frames(page, 3)
        f5 = snap_frame(page, 5)
        shutil.copyfile(f5, f"{SHOTS}/05_living_doorway_ref15.png")
        print("Saved 05_living_doorway_ref15.png", flush=True)

        # Move back to passage and breach the warehouse (ref_70.jpg angle!)
        walk_legally(page, 0.25, 0.1, record_every=8)
        walk_legally(page, 0.25, -9.6, record_every=6)

        # Aim at closest living enemy in warehouse
        enemy = page.evaluate("""() => {
            const g = window.__breachcam.game;
            let best = null, bestD = 999;
            for (const [id, tr] of g.remote.enemies) {
                if (!tr.samples.length) continue;
                const s = tr.samples[tr.samples.length - 1];
                if (s.a === 3) continue;
                const d = Math.hypot(s.x - g.pos.x, s.z - g.pos.z);
                if (d < bestD) { bestD = d; best = { id, x: s.x, z: s.z, d }; }
            }
            if (best) {
                g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                g.pitch = -0.01;
            }
            return best;
        }""")
        print("Warehouse enemy targeted:", enemy, flush=True)
        wait_frames(page, 3)
        f6 = snap_frame(page, 5)
        shutil.copyfile(f6, f"{SHOTS}/06_warehouse_enemy_ref70.png")
        print("Saved 06_warehouse_enemy_ref70.png", flush=True)

        # Fire at enemy to capture Shot 4 (firing + muzzle flash + bloom) AND get real server kills!
        saved_muzzle = False
        for burst in range(6):
            target = page.evaluate("""() => {
                const g = window.__breachcam.game;
                let best = null, bestD = 999;
                for (const [id, tr] of g.remote.enemies) {
                    if (!tr.samples.length) continue;
                    const s = tr.samples[tr.samples.length - 1];
                    if (s.a === 3) continue;
                    const d = Math.hypot(s.x - g.pos.x, s.z - g.pos.z);
                    if (d < bestD && d < 16) { bestD = d; best = { id, x: s.x, z: s.z, d }; }
                }
                if (best) {
                    g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                    g.pitch = -0.01;
                }
                return best;
            }""")
            if not target:
                break
            page.mouse.down(button="left")
            wait_frames(page, 1)
            fm = snap_frame(page, 2)
            if not saved_muzzle:
                shutil.copyfile(fm, f"{SHOTS}/04_firing_muzzle_bloom.png")
                saved_muzzle = True
                print("Saved 04_firing_muzzle_bloom.png", flush=True)
            time.sleep(0.35)
            page.mouse.up(button="left")
            wait_frames(page, 1)
            snap_frame(page, 1)

        # Advance to the hostage at (1.0, -16.8)
        walk_legally(page, 0.7, -15.3, record_every=5)
        page.evaluate("""() => {
            const g = window.__breachcam.game;
            const dx = 1.0 - g.pos.x, dz = -16.8 - g.pos.z;
            g.yaw = Math.atan2(-dx, -dz);
            g.pitch = -0.18;
        }""")
        wait_frames(page, 3)

        # Hold E to rescue the hostage!
        page.keyboard.down("KeyE")
        saved_hostage = False
        for tick in range(35):
            time.sleep(0.18)
            wait_frames(page, 1)
            if tick in (4, 8, 12, 16, 20):
                fh = snap_frame(page, 2)
                if tick == 8 and not saved_hostage:
                    shutil.copyfile(fh, f"{SHOTS}/07_hostage_rescue.png")
                    saved_hostage = True
                    print("Saved 07_hostage_rescue.png", flush=True)
            mode = page.evaluate("() => window.__breachcam?.game?.mode")
            if mode == "results":
                break
        page.keyboard.up("KeyE")
        wait_frames(page, 2)
        snap_frame(page, 6) # Mission Complete results screen!
        print("Post-rescue mode:", page.evaluate("() => window.__breachcam?.game?.mode"), flush=True)

        # Return to lobby to show updated live SQLite Leaderboard!
        page.goto(f"{BASE}/?callsign=VIPER", wait_until="domcontentloaded")
        time.sleep(1.8)
        f8 = snap_frame(page, 8)
        shutil.copyfile(f8, f"{SHOTS}/08_leaderboard_updated.png")
        print("Saved 08_leaderboard_updated.png", flush=True)

        print("Total clip frames:", frame_idx, "PAGE ERRORS:", errors, flush=True)
        browser.close()

    # Encode 1080p H.264 + silent AAC MP4 clip!
    subprocess.run([
        "ffmpeg", "-y",
        "-framerate", "6",
        "-i", f"{FRAMES}/f_%04d.png",
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-vf", "scale=1920:1080:flags=lanczos",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-r", "30",
        "-c:a", "aac", "-b:a", "128k", "-shortest",
        "-movflags", "+faststart",
        MP4_OUT,
    ], check=True)
    print("Encoded MP4:", MP4_OUT, flush=True)
    shutil.rmtree(FRAMES, ignore_errors=True)
finally:
    if ghost:
        ghost.terminate()
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
