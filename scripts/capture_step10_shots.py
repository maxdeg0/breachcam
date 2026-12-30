import os, time, json, math, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3112
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_s10_all.db"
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
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)

ghost_js = f"""
import WebSocket from 'ws';
const ws = new WebSocket('ws://127.0.0.1:{PORT}/ws');
let inMatch = false;
let x = 0.8, z = 12.6, yaw = 0, seq = 0;
ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', username: 'GHOST' }})));
ws.on('message', (d) => {{
  const m = JSON.parse(d.toString());
  if (m.t === 'welcome') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'OPS01' }})), 400);
  }} else if (m.t === 'error' && m.code === 'ROOM_NOT_FOUND') {{
    setTimeout(() => ws.send(JSON.stringify({{ t: 'lobby_join', code: 'OPS01' }})), 400);
  }} else if (m.t === 'match_start') {{
    inMatch = true;
  }}
}});
setInterval(() => {{
  if (!inMatch || ws.readyState !== 1) return;
  if (z > 6.8) {{ z -= 0.16; x = Math.max(-0.2, x - 0.03); yaw = 0.15; }}
  else {{ yaw = 2.7; }}
  ws.send(JSON.stringify({{ t: 'state', seq: ++seq, x, y: 0, z, yaw, pitch: -0.04, flags: 1 }}));
}}, 50);
"""

def wait_health():
    for _ in range(60):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return json.loads(r.read().decode())
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("Server did not become healthy")

def wait_frames(page, n=2):
    page.evaluate(f"() => new Promise(r => {{ let i=0; const f=()=>{{ if(++i>={n}) r(); else requestAnimationFrame(f); }}; requestAnimationFrame(f); }})")

def walk_to(page, tx, tz, yaw, pitch=0.0, step_size=0.6):
    # Move in small steps accepted by server anti-teleport, then set exact camera angle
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
        time.sleep(0.11)
    wait_frames(page, 3)

ghost = None
try:
    print("HEALTH:", wait_health(), flush=True)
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
        time.sleep(3.0)
        wait_frames(page, 2)

        # Start match
        page.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                break
            time.sleep(0.2)
        time.sleep(2.4)
        wait_frames(page, 2)

        # Shot 1: Corridor + 2nd player (GHOST) clearly visible ahead
        b_seen = page.evaluate("""() => {
            const g = window.__breachcam.game;
            const myId = window.__breachcam.net.pid;
            for (const [id, tr] of g.remote.players) {
                if (id === myId || !tr.samples.length) continue;
                const b = tr.samples[tr.samples.length - 1];
                g.yaw = Math.atan2(-(b.x - g.pos.x), -(b.z - g.pos.z));
                g.pitch = -0.02;
                if (g.turnVel) g.turnVel.set(0, 0);
                g.prevYaw = g.yaw; g.prevPitch = g.pitch;
                return b;
            }
            return null;
        }""")
        print("Remote GHOST:", b_seen, flush=True)
        wait_frames(page, 3)
        page.screenshot(path=f"{SHOTS}/s10_03_second_player.png")
        print("Saved s10_03_second_player.png", flush=True)

        # Walk down corridor to hallway (0, 0) then to living room doorway (-4, -1.1) looking into living room (z=-2..-8)
        walk_to(page, 0.0, 0.0, 0.0, 0.0)
        walk_to(page, -4.0, -0.4, 0.08, -0.06)
        page.screenshot(path=f"{SHOTS}/s10_04_living_ref15.png")
        print("Saved s10_04_living_ref15.png", flush=True)

        # Walk back to passage (0.25, -1.0) -> through warehouse door (0.25, -8.0) -> warehouse (0.25, -9.8)
        walk_to(page, 0.25, -0.4, 0.0, 0.0)
        walk_to(page, 0.25, -10.2, 0.06, 0.05)
        e_info = page.evaluate("""() => {
            const g = window.__breachcam.game;
            let best = null, bestD = 999;
            for (const [id, tr] of g.remote.enemies) {
                if (!tr.samples.length) continue;
                const s = tr.samples[tr.samples.length - 1];
                if (s.a === 3) continue;
                if (s.z > -7.5) continue; // prefer warehouse enemy!
                const d = Math.hypot(s.x - g.pos.x, s.z - g.pos.z);
                if (d < bestD) { bestD = d; best = { id, x: s.x, z: s.z, d }; }
            }
            if (best) {
                g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                g.pitch = 0.05;
                if (g.turnVel) g.turnVel.set(0, 0);
                g.prevYaw = g.yaw; g.prevPitch = g.pitch;
            }
            return best;
        }""")
        print("Warehouse enemy:", e_info, flush=True)
        wait_frames(page, 3)
        page.screenshot(path=f"{SHOTS}/s10_05_warehouse_ref70.png")
        print("Saved s10_05_warehouse_ref70.png", flush=True)

        # Shot 6: Firing / muzzle flash in warehouse toward enemy
        page.evaluate("() => { window.__breachcam.game.fire(); }")
        wait_frames(page, 1)
        page.screenshot(path=f"{SHOTS}/s10_06_firing_muzzle.png")
        print("Saved s10_06_firing_muzzle.png", flush=True)

        # Shot 7: Walk to hostage in warehouse & inspect seated hostage
        h_pos = page.evaluate("() => window.__breachcam.game.map.hostage")
        print("Hostage map pos:", h_pos, flush=True)
        hx, hz = h_pos["pos"][0], h_pos["pos"][2]
        walk_to(page, hx + 0.6, hz + 2.2, math.atan2(-(hx - (hx + 0.6)), -(hz - (hz + 2.2))), -0.18)
        page.screenshot(path=f"{SHOTS}/s10_07_hostage.png")
        print("Saved s10_07_hostage.png", flush=True)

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
