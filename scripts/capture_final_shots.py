import os, sys, time, json, math, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3095
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_final.db"
SHOTS = "/workspace/bodycam_fps/shots"
os.makedirs(SHOTS, exist_ok=True)
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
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

# Real live 2nd operator (GHOST) over WebSocket so VIPER sees GHOST in real time with zero extra SwiftShader load
ghost_js = f"""
import WebSocket from 'ws';
const ws = new WebSocket('ws://127.0.0.1:{PORT}/ws');
let inMatch = false;
let x = 0.9, z = 12.6, yaw = 0, seq = 0;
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
// Move GHOST smoothly down the corridor ahead of VIPER (z: 12.6 -> 7.2) and look slightly back toward VIPER
setInterval(() => {{
  if (!inMatch) return;
  if (z > 7.4) {{ z -= 0.16; x = Math.max(-0.1, x - 0.03); yaw = 0.15; }}
  else {{ yaw = 2.65; }}
  ws.send(JSON.stringify({{ t: 'state', seq: ++seq, x, y: 0, z, yaw, pitch: -0.05, flags: 1 }}));
}}, 50);
"""
ghost = None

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

        # Start GHOST 2nd client now that OPS01 exists
        ghost = subprocess.Popen(["node", "--input-type=module", "-e", ghost_js], cwd="/workspace/bodycam_fps")
        for _ in range(40):
            if page.evaluate("() => window.__breachcam?.game?.opCount") == 2:
                break
            time.sleep(0.2)

        # Wait briefly for PBR textures + HDRI + GLTFs to finish loading
        time.sleep(3.0)
        wait_frames(page, 2)

        # 1. Lobby with 2 operators (VIPER + GHOST)
        page.screenshot(path=f"{SHOTS}/01_lobby.png")
        print("Saved 01_lobby.png (ops:", page.evaluate("() => window.__breachcam.game.opCount"), ")", flush=True)

        # Deploy BOTH operators!
        page.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(50):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                break
            time.sleep(0.2)
        time.sleep(0.8)
        wait_frames(page, 2)

        # 2. Bodycam corridor with flashlight
        page.screenshot(path=f"{SHOTS}/02_bodycam_corridor.png")
        print("Saved 02_bodycam_corridor.png", flush=True)

        # 3. Second player GHOST visible in corridor with flashlight!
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
        wait_frames(page, 2)
        page.screenshot(path=f"{SHOTS}/03_second_player.png")
        print("Saved 03_second_player.png", flush=True)

        # 4. Firing + muzzle flash + bloom
        page.evaluate("() => { const g = window.__breachcam.game; g.yaw = 0.04; g.pitch = 0.0; }")
        wait_frames(page, 2)
        page.mouse.down(button="left")
        wait_frames(page, 1)
        page.screenshot(path=f"{SHOTS}/04_firing_muzzle_bloom.png")
        page.mouse.up(button="left")
        print("Saved 04_firing_muzzle_bloom.png", flush=True)

        # 5. Living room doorway (ref_15 angle: looking through doorway into living room with armchair & enemy)
        page.evaluate("() => { const g = window.__breachcam.game; g.pos.set(-3.9, 0, -1.2); g.yaw = 0.25; g.pitch = -0.08; }")
        wait_frames(page, 2)
        page.screenshot(path=f"{SHOTS}/05_living_doorway_ref15.png")
        print("Saved 05_living_doorway_ref15.png", flush=True)

        # 6. Warehouse + rigged enemies (ref_70 angle)
        page.evaluate("""() => {
            const g = window.__breachcam.game;
            g.pos.set(0.25, 0, -9.8);
            let best = null, bestD = 999;
            for (const [id, tr] of g.remote.enemies) {
                if (!tr.samples.length) continue;
                const s = tr.samples[tr.samples.length - 1];
                if (s.a === 3) continue;
                const d = Math.hypot(s.x - g.pos.x, s.z - g.pos.z);
                if (d < bestD) { bestD = d; best = s; }
            }
            if (best) {
                g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                g.pitch = -0.02;
            } else { g.yaw = 0.0; g.pitch = -0.02; }
        }""")
        wait_frames(page, 2)
        page.screenshot(path=f"{SHOTS}/06_warehouse_enemy_ref70.png")
        print("Saved 06_warehouse_enemy_ref70.png", flush=True)

        # 7. Hostage seated hunched on chair in warehouse
        page.evaluate("""() => {
            const g = window.__breachcam.game;
            g.pos.set(0.6, 0, -14.2);
            const dx = 1.0 - g.pos.x, dz = -16.8 - g.pos.z;
            g.yaw = Math.atan2(-dx, -dz);
            g.pitch = -0.14;
        }""")
        wait_frames(page, 2)
        page.screenshot(path=f"{SHOTS}/07_hostage_rescue.png")
        print("Saved 07_hostage_rescue.png", flush=True)

        if ghost:
            ghost.terminate()
            ghost = None

        # Complete a real 2-client WebSocket match against THIS server so SQLite records kills + hostage rescue + win!
        seed_js = f"""
import WebSocket from 'ws';
const url = 'ws://127.0.0.1:{PORT}/ws';
function mk(name) {{
  return new Promise((resolve, reject) => {{
    const ws = new WebSocket(url);
    const msgs = [];
    ws.on('message', d => msgs.push(JSON.parse(d.toString())));
    ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', username: name }})));
    const iv = setInterval(() => {{
      const w = msgs.find(m => m.t === 'welcome');
      if (w) {{ clearInterval(iv); resolve({{ ws, msgs, pid: w.pid }}); }}
    }}, 30);
    ws.on('error', reject);
  }});
}}
const a = await mk('VIPER');
const b = await mk('GHOST');
a.ws.send(JSON.stringify({{ t: 'lobby_create', code: 'LIVE9' }}));
await new Promise(r => setTimeout(r, 150));
b.ws.send(JSON.stringify({{ t: 'lobby_join', code: 'LIVE9' }}));
await new Promise(r => setTimeout(r, 150));
a.ws.send(JSON.stringify({{ t: 'lobby_start' }}));
await new Promise(r => setTimeout(r, 3400));
async function move(c, x0, z0, x1, z1) {{
  const dist = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.max(1, Math.ceil(dist / 0.22));
  for (let i = 1; i <= steps; i++) {{
    const t = i / steps;
    c.ws.send(JSON.stringify({{ t: 'state', seq: i, x: x0+(x1-x0)*t, y: 0, z: z0+(z1-z0)*t, yaw: 0, pitch: 0, flags: 1 }}));
    await new Promise(r => setTimeout(r, 40));
  }}
}}
await move(a, -0.9, 12.6, 0.25, 0.5);
await move(a, 0.25, 0.5, 0.25, -10.0);
for (let round = 0; round < 3; round++) {{
  const snap = a.msgs.filter(m => m.t === 'snapshot').pop();
  if (!snap) break;
  for (const e of snap.es) {{
    if (e[5] === 3) continue;
    const dx = e[1] - 0.25, dz = e[2] - (-10.0), d = Math.hypot(dx, dz);
    if (d < 12) {{
      for (let s = 0; s < 3; s++) {{
        a.ws.send(JSON.stringify({{ t: 'fire', id: round*100+s, origin: [0.25, 1.55, -10.0], dir: [dx/d, -0.04, dz/d] }}));
        await new Promise(r => setTimeout(r, 110));
      }}
    }}
  }}
}}
await move(a, 0.25, -10.0, 0.8, -15.6);
for (let i = 0; i < 60; i++) {{
  a.ws.send(JSON.stringify({{ t: 'rescue', active: true }}));
  if (a.msgs.some(m => m.t === 'match_end')) break;
  await new Promise(r => setTimeout(r, 75));
}}
a.ws.close(); b.ws.close();
process.exit(0);
"""
        subprocess.run(["node", "--input-type=module", "-e", seed_js], cwd="/workspace/bodycam_fps", check=True)
        time.sleep(0.5)

        # 8. Updated Leaderboard from SQLite!
        page.goto(f"{BASE}/?callsign=VIPER", wait_until="domcontentloaded")
        time.sleep(1.8)
        page.screenshot(path=f"{SHOTS}/08_leaderboard_updated.png")
        print("Saved 08_leaderboard_updated.png", flush=True)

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
