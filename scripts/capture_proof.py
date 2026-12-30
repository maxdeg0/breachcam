import os, sys, time, json, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3099
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam.db"
SHOTS = "/workspace/bodycam_fps/shots"
os.makedirs(SHOTS, exist_ok=True)
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)

# 1. Start the built server against /workspace/bodycam_fps/data/breachcam.db
env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH

srv = subprocess.Popen(
    ["npx", "tsx", "server/index.ts"],
    cwd="/workspace/bodycam_fps",
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)

def wait_health():
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return json.loads(r.read().decode())
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("Server did not become healthy")

try:
    health = wait_health()
    print("HEALTH:", json.dumps(health))

    # Seed one real match via the server's WS protocol? Even better: let's check if DB already has matches,
    # and if not, run a quick 2-client WebSocket match against THIS server so Lobby Leaderboard shows real DB rows!
    with urllib.request.urlopen(f"{BASE}/api/leaderboard", timeout=2) as r:
        lb = json.loads(r.read().decode())
    if not lb.get("players"):
        seed_js = f"""
import WebSocket from 'ws';
const url = 'ws://127.0.0.1:{PORT}/ws';
function mk(name) {{
  return new Promise((resolve, reject) => {{
    const ws = new WebSocket(url);
    const msgs = [];
    ws.on('message', d => msgs.push(JSON.parse(d.toString())));
    ws.on('open', () => ws.send(JSON.stringify({{ t: 'hello', callsign: name }})));
    const iv = setInterval(() => {{
      const w = msgs.find(m => m.t === 'welcome');
      if (w) {{ clearInterval(iv); resolve({{ ws, msgs, pid: w.pid }}); }}
    }}, 30);
    ws.on('error', reject);
  }});
}}
const a = await mk('VIPER');
const b = await mk('GHOST');
a.ws.send(JSON.stringify({{ t: 'lobby_create' }}));
await new Promise(r => setTimeout(r, 200));
const ls = a.msgs.filter(m => m.t === 'lobby_state').pop();
const code = ls.code;
b.ws.send(JSON.stringify({{ t: 'lobby_join', code }}));
await new Promise(r => setTimeout(r, 200));
a.ws.send(JSON.stringify({{ t: 'lobby_start' }}));
await new Promise(r => setTimeout(r, 300));
// Fire a couple shots so stats are recorded in SQLite
const snap = a.msgs.filter(m => m.t === 'snap').pop();
const me = snap.players.find(p => p.pid === a.pid);
for (let i = 0; i < 3; i++) {{
  a.ws.send(JSON.stringify({{ t: 'fire', seq: i+1, ox: me.x, oy: me.y+1.6, oz: me.z, dx: 0, dy: 0, dz: -1 }}));
  await new Promise(r => setTimeout(r, 150));
}}
// Move A to hostage and secure if possible, or just disconnect cleanly after testing
a.ws.close(); b.ws.close();
process.exit(0);
"""
        subprocess.run(["node", "--input-type=module", "-e", seed_js], cwd="/workspace/bodycam_fps", check=True)
        time.sleep(0.5)

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-unsafe-swiftshader",
                "--ignore-gpu-blocklist",
                "--no-sandbox",
            ],
        )
        ctx_a = browser.new_context(viewport={"width": 1280, "height": 720})
        ctx_b = browser.new_context(viewport={"width": 1280, "height": 720})
        page_a = ctx_a.new_page()
        page_b = ctx_b.new_page()

        errors = []
        page_a.on("pageerror", lambda e: errors.append(f"A: {e}"))
        page_b.on("pageerror", lambda e: errors.append(f"B: {e}"))

        # 1. Lobby screen screenshot
        page_a.goto(BASE, wait_until="networkidle")
        time.sleep(1.5)
        page_a.screenshot(path=f"{SHOTS}/01_lobby_leaderboard.png")
        print("Saved 01_lobby_leaderboard.png")

        # 2. Deploy 2 live clients into the SAME room via URL params
        room_code = "LIVE1"
        page_a.goto(f"{BASE}/?callsign=VIPER&room={room_code}&autodeploy=1", wait_until="networkidle")
        time.sleep(1.8)
        page_b.goto(f"{BASE}/?callsign=GHOST&room={room_code}&autodeploy=1", wait_until="networkidle")
        time.sleep(2.5)

        # Client A corridor view
        page_a.screenshot(path=f"{SHOTS}/02_clientA_bodycam_corridor.png")
        print("Saved 02_clientA_bodycam_corridor.png")

        # Move Client B slightly forward so A can clearly see B's tactical avatar + flashlight
        page_b.keyboard.down("KeyW")
        time.sleep(1.8)
        page_b.keyboard.up("KeyW")
        time.sleep(0.8)

        # Turn Client A slightly left/toward B and Client B back toward A using exposed game or mouse/eval
        # Check if window.__breachcam or similar exists, or use keyboard/mouse
        has_dbg = page_a.evaluate("() => typeof window.__breachcam !== 'undefined'")
        print("has __breachcam:", has_dbg)

        # Take Client A looking forward/right with B ahead in the corridor
        page_a.screenshot(path=f"{SHOTS}/03_clientA_multiplayer_sync.png")
        print("Saved 03_clientA_multiplayer_sync.png")

        # Take Client B's live perspective in the same room
        page_b.screenshot(path=f"{SHOTS}/04_clientB_multiplayer_sync.png")
        print("Saved 04_clientB_multiplayer_sync.png")

        # Client A ADS (right mouse button)
        page_a.mouse.move(640, 360)
        page_a.mouse.down(button="right")
        time.sleep(1.2)
        page_a.screenshot(path=f"{SHOTS}/05_clientA_ads_reddot.png")
        print("Saved 05_clientA_ads_reddot.png")

        # Client A fire while ADS
        page_a.mouse.down(button="left")
        time.sleep(0.4)
        page_a.screenshot(path=f"{SHOTS}/06_clientA_firing.png")
        page_a.mouse.up(button="left")
        page_a.mouse.up(button="right")
        print("Saved 06_clientA_firing.png")

        # Check HUD state on both clients
        hud_a = page_a.evaluate("() => document.body.innerText.slice(0, 300)")
        hud_b = page_b.evaluate("() => document.body.innerText.slice(0, 300)")
        print("HUD A:", repr(hud_a))
        print("HUD B:", repr(hud_b))
        print("PAGE ERRORS:", errors)

        browser.close()

    # Verify DB rows using Node's built-in node:sqlite
    db_check = subprocess.run(
        ["node", "-e", f"""
const {{ DatabaseSync }} = require('node:sqlite');
const db = new DatabaseSync('{DB_PATH}');
console.log('PLAYERS:', JSON.stringify(db.prepare('SELECT id, username, kills, deaths, shots_fired, matches_played FROM players').all()));
console.log('MATCHES:', JSON.stringify(db.prepare('SELECT id, room_code, status, winner_name FROM matches').all()));
console.log('MATCH_PLAYERS:', JSON.stringify(db.prepare('SELECT match_id, player_id, kills, deaths, shots_fired FROM match_players').all()));
"""],
        cwd="/workspace/bodycam_fps",
        capture_output=True,
        text=True,
    )
    print(db_check.stdout)
    if db_check.stderr:
        print("DB STDERR:", db_check.stderr)
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
