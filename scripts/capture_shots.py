import os, sys, time, json, math, subprocess, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3098
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/workspace/bodycam_fps/data/breachcam_verify.db"
SHOTS = "/workspace/bodycam_fps/shots"
os.makedirs(SHOTS, exist_ok=True)
os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
if os.path.exists(DB_PATH):
    os.remove(DB_PATH)

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH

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

def wait_frames(page, n=6):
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
        ctx_a = browser.new_context(viewport={"width": 1280, "height": 720})
        ctx_b = browser.new_context(viewport={"width": 1280, "height": 720})
        page_a = ctx_a.new_page()
        page_b = ctx_b.new_page()

        errors = []
        page_a.on("pageerror", lambda e: errors.append(f"A: {e}"))
        page_b.on("pageerror", lambda e: errors.append(f"B: {e}"))

        # 1. Lobby screen (connect VIPER to room OPS01, then GHOST joins OPS01)
        room = "OPS01"
        page_a.goto(f"{BASE}/?callsign=VIPER&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        time.sleep(1.5)
        page_b.goto(f"{BASE}/?callsign=GHOST&room={room}&nolock=1&debug=1", wait_until="domcontentloaded")
        time.sleep(1.5)

        # Shot 1: Lobby with both operators in room
        page_a.screenshot(path=f"{SHOTS}/01_lobby.png")
        print("Saved 01_lobby.png", flush=True)

        # Start match from host (VIPER)
        page_a.evaluate("() => window.__breachcam.net.send({ t: 'lobby_start' })")

        # Wait until both are in match mode
        for _ in range(50):
            ma = page_a.evaluate("() => window.__breachcam?.game?.mode")
            mb = page_b.evaluate("() => window.__breachcam?.game?.mode")
            if ma == "match" and mb == "match":
                break
            time.sleep(0.25)
        print("Modes:", page_a.evaluate("() => window.__breachcam?.game?.mode"), page_b.evaluate("() => window.__breachcam?.game?.mode"), flush=True)
        wait_frames(page_a, 8)
        wait_frames(page_b, 8)

        # Shot 2: Bodycam first-person view with flashlight
        page_a.screenshot(path=f"{SHOTS}/02_bodycam_flashlight.png")
        print("Saved 02_bodycam_flashlight.png", flush=True)

        # Shot 3: Second player visible ahead in corridor
        # Move B forward ~3.5m and slightly left so A sees B clearly in flashlight beam
        page_b.keyboard.down("KeyW")
        time.sleep(1.2)
        page_b.keyboard.up("KeyW")
        page_b.keyboard.down("KeyA")
        time.sleep(0.45)
        page_b.keyboard.up("KeyA")
        # Turn B slightly back toward A so B's flashlight & gear face A, and turn A toward B
        page_b.evaluate("() => { window.__breachcam.game.yaw = 2.6; }")
        b_pos = page_a.evaluate("""() => {
            const g = window.__breachcam.game;
            const myId = window.__breachcam.net.pid;
            for (const [id, tr] of g.remote.players) {
                if (id === myId || !tr.samples.length) continue;
                const b = tr.samples[tr.samples.length - 1];
                const dx = b.x - g.pos.x, dz = b.z - g.pos.z;
                g.yaw = Math.atan2(-dx, -dz);
                g.pitch = -0.05;
                return b;
            }
            return null;
        }""")
        print("Remote player B seen by A:", b_pos, flush=True)
        wait_frames(page_a, 8)
        page_a.screenshot(path=f"{SHOTS}/03_second_player.png")
        print("Saved 03_second_player.png", flush=True)

        # Shot 4: Firing and muzzle flash (aim down corridor and fire)
        page_a.evaluate("() => { const g = window.__breachcam.game; g.yaw = 0.08; g.pitch = 0.0; }")
        wait_frames(page_a, 3)
        page_a.mouse.down(button="left")
        wait_frames(page_a, 2)
        page_a.screenshot(path=f"{SHOTS}/04_firing_muzzle.png")
        page_a.mouse.up(button="left")
        print("Saved 04_firing_muzzle.png", flush=True)

        # Helper to walk to target x,z via real KeyW
        def walk_to(page, tx, tz, timeout_s=14.0):
            t0 = time.time()
            page.keyboard.down("KeyW")
            try:
                while time.time() - t0 < timeout_s:
                    st = page.evaluate("""([tx, tz]) => {
                        const g = window.__breachcam.game;
                        const dx = tx - g.pos.x, dz = tz - g.pos.z;
                        const d = Math.hypot(dx, dz);
                        if (d > 0.25) {
                            g.yaw = Math.atan2(-dx, -dz);
                            g.pitch = -0.02;
                        }
                        return { x: g.pos.x, z: g.pos.z, d, hp: g.hp, dead: g.dead };
                    }""", [tx, tz])
                    if st["d"] < 0.7 or st["dead"]:
                        return st
                    time.sleep(0.1)
            finally:
                page.keyboard.up("KeyW")
            return page.evaluate("() => ({ x: window.__breachcam.game.pos.x, z: window.__breachcam.game.pos.z, hp: window.__breachcam.game.hp, dead: window.__breachcam.game.dead })")

        print("Walking A to hallway...", walk_to(page_a, 0.25, 0.5, 7.0), flush=True)
        print("Walking A to passage...", walk_to(page_a, 0.25, -8.5, 7.0), flush=True)
        print("Walking A into warehouse...", walk_to(page_a, 0.25, -10.2, 4.0), flush=True)

        # Aim at closest living enemy and capture Shot 5: Enemy
        enemy_info = page_a.evaluate("""() => {
            const g = window.__breachcam.game;
            let best = null, bestD = 999;
            for (const [id, tr] of g.remote.enemies) {
                if (!tr.samples.length) continue;
                const s = tr.samples[tr.samples.length - 1];
                if (s.a === 3) continue; // dead
                const dx = s.x - g.pos.x, dz = s.z - g.pos.z;
                const d = Math.hypot(dx, dz);
                if (d < bestD) { bestD = d; best = { id, x: s.x, z: s.z, d, hp: s.b }; }
            }
            if (best) {
                g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                g.pitch = -0.02;
            }
            return best;
        }""")
        print("Closest enemy:", enemy_info, flush=True)
        wait_frames(page_a, 6)
        page_a.screenshot(path=f"{SHOTS}/05_enemy.png")
        print("Saved 05_enemy.png", flush=True)

        # Kill nearby enemies in warehouse so we can rescue the hostage safely
        for _ in range(5):
            aimed = page_a.evaluate("""() => {
                const g = window.__breachcam.game;
                let best = null, bestD = 999;
                for (const [id, tr] of g.remote.enemies) {
                    if (!tr.samples.length) continue;
                    const s = tr.samples[tr.samples.length - 1];
                    if (s.a === 3) continue;
                    const dx = s.x - g.pos.x, dz = s.z - g.pos.z;
                    const d = Math.hypot(dx, dz);
                    if (d < bestD && d < 14) { bestD = d; best = { id, x: s.x, z: s.z, d }; }
                }
                if (best) {
                    g.yaw = Math.atan2(-(best.x - g.pos.x), -(best.z - g.pos.z));
                    g.pitch = -0.02;
                }
                return best;
            }""")
            if not aimed:
                break
            page_a.mouse.down(button="left")
            time.sleep(0.55)
            page_a.mouse.up(button="left")
            time.sleep(0.15)

        # Walk to hostage at (1.0, -15.6)
        print("Walking A to hostage...", walk_to(page_a, 0.8, -15.4, 7.0), flush=True)
        # Look at hostage (1.0, -16.8)
        page_a.evaluate("""() => {
            const g = window.__breachcam.game;
            const dx = 1.0 - g.pos.x, dz = -16.8 - g.pos.z;
            g.yaw = Math.atan2(-dx, -dz);
            g.pitch = -0.22;
        }""")
        # Hold KeyE to start rescuing hostage
        page_a.keyboard.down("KeyE")
        time.sleep(1.2)
        wait_frames(page_a, 4)
        page_a.screenshot(path=f"{SHOTS}/06_hostage_rescue.png")
        print("Saved 06_hostage_rescue.png", flush=True)
        # Keep holding E until match ends (results screen)
        for _ in range(35):
            m = page_a.evaluate("() => window.__breachcam?.game?.mode")
            if m == "results":
                break
            time.sleep(0.2)
        page_a.keyboard.up("KeyE")
        print("Post-rescue mode:", page_a.evaluate("() => window.__breachcam?.game?.mode"), flush=True)
        time.sleep(0.8)

        # Shot 7: Leaderboard (go back to lobby URL to view updated SQLite leaderboard!)
        page_b.goto(BASE, wait_until="domcontentloaded")
        time.sleep(1.5)
        page_b.screenshot(path=f"{SHOTS}/07_leaderboard.png")
        print("Saved 07_leaderboard.png", flush=True)

        print("PAGE ERRORS:", errors, flush=True)
        browser.close()
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
