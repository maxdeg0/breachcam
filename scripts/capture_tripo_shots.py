import os, time, json, math, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3114
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_tripo_shots.db"
SHOTS = "/workspace/bodycam_fps/shots"
os.makedirs(SHOTS, exist_ok=True)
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
let x = 0.25, z = 9.8, yaw = 3.05, seq = 0;
ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', username: 'GHOST' }})));
ws.on('message', (d) => {{
  const m = JSON.parse(d.toString());
  if (m.t === 'welcome') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'TRP01' }})), 300);
  }} else if (m.t === 'error' && m.code === 'ROOM_NOT_FOUND') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'TRP01' }})), 300);
  }} else if (m.t === 'match_start') {{
    inMatch = true;
  }}
}});
setInterval(() => {{
  if (!inMatch || ws.readyState !== 1) return;
  ws.send(JSON.stringify({{ t: 'state', seq: ++seq, x, y: 0, z, yaw, pitch: -0.02, flags: 1 }}));
}}, 50);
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

def wait_frames(page, n=4):
    page.evaluate(f"() => new Promise(r => {{ let i=0; const f=()=>{{ if(++i>={n}) r(); else requestAnimationFrame(f); }}; requestAnimationFrame(f); }})")

def set_aim(page, yaw, pitch):
    page.evaluate("""([yaw, pitch]) => {
        const g = window.__breachcam.game;
        g.yaw = yaw; g.pitch = pitch;
        if (g.turnVel) g.turnVel.set(0, 0);
        g.prevYaw = yaw; g.prevPitch = pitch;
    }""", [yaw, pitch])

def walk_to(page, tx, tz, yaw, pitch=0.0, step_size=0.55):
    cur = page.evaluate("() => [window.__breachcam.game.pos.x, window.__breachcam.game.pos.z]")
    cx, cz = cur[0], cur[1]
    dist = math.hypot(tx - cx, tz - cz)
    steps = max(1, int(math.ceil(dist / step_size)))
    for i in range(1, steps + 1):
        nx = cx + (tx - cx) * (i / steps)
        nz = cz + (tz - cz) * (i / steps)
        page.evaluate("""([x, z, yaw, pitch]) => {
            const g = window.__breachcam.game;
            g.pos.set(x, 0, z);
            g.yaw = yaw;
            g.pitch = pitch;
            if (g.turnVel) g.turnVel.set(0, 0);
            g.prevYaw = yaw; g.prevPitch = pitch;
        }""", [nx, nz, yaw, pitch])
        time.sleep(0.08)
    wait_frames(page, 4)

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
        ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))

        room = "TRP01"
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

        time.sleep(4.5)
        wait_frames(page, 3)

        page.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                break
            time.sleep(0.2)
        time.sleep(3.5)
        wait_frames(page, 4)

        # 1. Tripo SWAT Operator teammate GHOST up close in corridor
        walk_to(page, -0.1, 12.1, -0.15, -0.02)
        b_seen = page.evaluate("""() => {
            const g = window.__breachcam.game;
            const myId = window.__breachcam.net.pid;
            for (const [id, tr] of g.remote.players) {
                if (id === myId || !tr.samples.length) continue;
                const b = tr.samples[tr.samples.length - 1];
                g.yaw = Math.atan2(-(b.x - g.pos.x), -(b.z - g.pos.z));
                g.pitch = -0.03;
                if (g.turnVel) g.turnVel.set(0, 0);
                g.prevYaw = g.yaw; g.prevPitch = g.pitch;
                return b;
            }
            return null;
        }""")
        print("GHOST:", b_seen, flush=True)
        wait_frames(page, 4)
        page.screenshot(path=f"{SHOTS}/tripo_01_swat_operator.png")
        print("SAVED tripo_01_swat_operator.png", flush=True)

        # 2. Living room doorway (Tripo sofa + desk + enemy inside living room)
        walk_to(page, 0.0, 0.0, 0.0, 0.0)
        walk_to(page, -4.0, -0.4, 0.12, -0.05)
        page.screenshot(path=f"{SHOTS}/tripo_02_living_sofa_desk.png")
        print("SAVED tripo_02_living_sofa_desk.png", flush=True)

        # 3. Walk into warehouse cleanly through doorway (0.25, -0.4 -> 0.25, -9.8)
        walk_to(page, 0.25, -0.4, 0.0, 0.0)
        walk_to(page, 0.25, -9.8, 0.0, 0.02)

        # Find closest alive warehouse enemy and walk to ~2.4m in front of them for crisp close-up!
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
        print("WAREHOUSE ENEMY:", e_info, flush=True)
        if e_info:
            ex, ez = e_info["x"], e_info["z"]
            # Step toward enemy stopping ~2.4m away
            dx, dz = ex - 0.25, ez - (-9.8)
            dist = max(0.1, math.hypot(dx, dz))
            stop_d = max(0.0, dist - 2.35)
            tx = 0.25 + dx * (stop_d / dist)
            tz = -9.8 + dz * (stop_d / dist)
            yaw = math.atan2(-(ex - tx), -(ez - tz))
            walk_to(page, tx, tz, yaw, -0.02)
        page.screenshot(path=f"{SHOTS}/tripo_03_enemy_closeup.png")
        print("SAVED tripo_03_enemy_closeup.png", flush=True)

        # 4. Wide warehouse shot showing FULL-SCALE Tripo shipping containers, forklift, metal shelves, boxes, pallets, barrels
        walk_to(page, 0.25, -9.6, 0.42, 0.04)
        page.screenshot(path=f"{SHOTS}/tripo_04_warehouse_containers_left.png")
        print("SAVED tripo_04_warehouse_containers_left.png", flush=True)

        set_aim(page, -0.45, 0.03)
        wait_frames(page, 5)
        page.screenshot(path=f"{SHOTS}/tripo_05_warehouse_containers_right.png")
        print("SAVED tripo_05_warehouse_containers_right.png", flush=True)

        # 6. Civilian hostage in warehouse
        h_pos = page.evaluate("() => window.__breachcam.game.map.hostage")
        print("HOSTAGE:", h_pos, flush=True)
        hx, hz = h_pos["pos"][0], h_pos["pos"][2]
        tx, tz = hx + 0.4, hz + 2.2
        yaw = math.atan2(-(hx - tx), -(hz - tz))
        walk_to(page, tx, tz, yaw, -0.14)
        page.screenshot(path=f"{SHOTS}/tripo_06_hostage_civilian.png")
        print("SAVED tripo_06_hostage_civilian.png", flush=True)

        print("PAGE ERRORS:", errors, flush=True)
        browser.close()
finally:
    if ghost:
        ghost.terminate()
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
