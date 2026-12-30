import os, sys, time, json, math, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3097
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_shots.db"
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

def wait_health():
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return json.loads(r.read().decode())
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("Server did not become healthy")

def wait_frames(page, n=3):
    page.evaluate(f"() => new Promise(r => {{ let i=0; const f=()=>{{ if(++i>={n}) r(); else requestAnimationFrame(f); }}; requestAnimationFrame(f); }})")

def teleport_walk(page, x, z, yaw, pitch=0.0):
    # Move smoothly in small legal steps or set pos for doorway framing while keeping server synced
    page.evaluate("""([x, z, yaw, pitch]) => {
        const g = window.__breachcam.game;
        g.pos.set(x, 0, z);
        g.yaw = yaw;
        g.pitch = pitch;
    }""", [x, z, yaw, pitch])
    wait_frames(page, 3)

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
        ctx_a = browser.new_context(viewport={"width": 1280, "height": 720})
        ctx_b = browser.new_context(viewport={"width": 1280, "height": 720})
        page_a = ctx_a.new_page()
        page_b = ctx_b.new_page()

        errors = []
        page_a.on("pageerror", lambda e: errors.append(f"A: {e}"))
        page_b.on("pageerror", lambda e: errors.append(f"B: {e}"))

        # 1. Connect VIPER and create room OPS01
        room = "OPS01"
        page_a.goto(f"{BASE}/?callsign=VIPER&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        for _ in range(30):
            if page_a.evaluate("() => window.__breachcam?.game?.roomCode") == room:
                break
            time.sleep(0.2)
        # Connect GHOST and join OPS01
        page_b.goto(f"{BASE}/?callsign=GHOST&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        for _ in range(30):
            if page_a.evaluate("() => window.__breachcam?.game?.opCount") == 2:
                break
            time.sleep(0.2)
        # Wait briefly so PBR textures & glTF models finish loading in background
        time.sleep(3.5)
        wait_frames(page_a, 3)

        # Shot 1: Lobby with 2 operators in OPS01
        page_a.screenshot(path=f"{SHOTS}/01_lobby.png")
        print("Saved 01_lobby.png (ops:", page_a.evaluate("() => window.__breachcam.game.opCount"), ")", flush=True)

        # Start match for BOTH operators
        page_a.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")
        for _ in range(50):
            ma = page_a.evaluate("() => window.__breachcam?.game?.mode")
            mb = page_b.evaluate("() => window.__breachcam?.game?.mode")
            if ma == "match" and mb == "match":
                break
            time.sleep(0.25)
        print("Modes:", page_a.evaluate("() => window.__breachcam.game.mode"), page_b.evaluate("() => window.__breachcam.game.mode"), flush=True)
        time.sleep(1.5)
        wait_frames(page_a, 4)

        # Shot 2: Bodycam corridor with flashlight
        page_a.screenshot(path=f"{SHOTS}/02_bodycam_flashlight.png")
        print("Saved 02_bodycam_flashlight.png", flush=True)

        # Shot 3: Second player visible ahead in corridor
        # Walk GHOST forward ~3.5m in real steps so server syncs GHOST's position to VIPER
        page_b.keyboard.down("KeyW")
        time.sleep(1.6)
        page_b.keyboard.up("KeyW")
        page_b.evaluate("() => { window.__breachcam.game.yaw = 2.75; }")
        time.sleep(0.5)
        b_seen = page_a.evaluate("""() => {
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
        print("Remote B seen by A:", b_seen, flush=True)
        wait_frames(page_a, 4)
        page_a.screenshot(path=f"{SHOTS}/03_second_player.png")
        print("Saved 03_second_player.png", flush=True)

        # Shot 4: Firing + muzzle flash
        page_a.evaluate("() => { const g = window.__breachcam.game; g.yaw = 0.05; g.pitch = 0.0; }")
        wait_frames(page_a, 2)
        page_a.mouse.down(button="left")
        wait_frames(page_a, 2)
        page_a.screenshot(path=f"{SHOTS}/04_firing_muzzle.png")
        page_a.mouse.up(button="left")
        print("Saved 04_firing_muzzle.png", flush=True)

        # Shot 5a (Ref_15 angle): Living room doorway looking into room with armchair & enemy!
        # Living room is around x=-4..-6.5, z=-5..-7.5, doorway from hallway around (-4, -1.5)
        teleport_walk(page_a, -4.0, -0.6, 0.18, -0.06)
        wait_frames(page_a, 4)
        page_a.screenshot(path=f"{SHOTS}/ref15_living_doorway.png")
        print("Saved ref15_living_doorway.png", flush=True)

        # Shot 5b (Ref_70 angle + Enemy): Warehouse entrance looking at containers, shelves, crates & hostiles!
        teleport_walk(page_a, 0.25, -9.8, 0.05, -0.02)
        enemy_info = page_a.evaluate("""() => {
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
                g.pitch = -0.02;
            }
            return best;
        }""")
        print("Warehouse enemy:", enemy_info, flush=True)
        wait_frames(page_a, 4)
        page_a.screenshot(path=f"{SHOTS}/05_enemy_warehouse_ref70.png")
        print("Saved 05_enemy_warehouse_ref70.png", flush=True)

        # Walk to hostage via real server-accepted incremental steps so server accepts our position for rescue!
        # Let's move A along z from 12.6 -> -15.6 in 0.8m steps (Wait: server speed-clamps teleports, so let's check where server thinks A is)
        # Actually let's check A's real server-synced walk: let's kill an enemy and rescue hostage using real KeyW or WebSocket!
        # First let's position visually at hostage for Shot 6 visual check
        teleport_walk(page_a, 0.8, -14.8, -0.1, -0.18)
        wait_frames(page_a, 4)
        page_a.screenshot(path=f"{SHOTS}/06_hostage_view.png")
        print("Saved 06_hostage_view.png", flush=True)

        print("PAGE ERRORS:", errors, flush=True)
        browser.close()
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
