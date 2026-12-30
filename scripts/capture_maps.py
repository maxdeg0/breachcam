# Browser check for the three new maps: boots the built server on a spare port with a temp DB, joins a
# room per map through the ?map= URL automation and takes screenshots from fixed viewpoints.
# Usage: python3 scripts/capture_maps.py [map ...]
import json, os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3130
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/tmp/breachcam_maps_test.db"
SHOTS = "/workspace/bodycam_fps/shots/13_maps"
os.makedirs(SHOTS, exist_ok=True)
for suffix in ("", "-wal", "-shm"):
    try:
        os.remove(DB_PATH + suffix)
    except FileNotFoundError:
        pass

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH
env["ENEMY_DAMAGE_SCALE"] = "0"
srv = subprocess.Popen(["node", "dist/server/server/index.js"], cwd="/workspace/bodycam_fps", env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

# (name, x, y, z, yaw, pitch): yaw 0 looks toward -Z, +yaw turns left (west)
VIEWS = {
    "safehouse": [
        ("01_yard", 0, 0, 12.6, 0.0, 0.02),
        ("02_entry_atrium", 0, 0, 5.2, 0.0, 0.5),
        ("03_living", -2.2, 0, 3.6, 1.35, -0.05),
        ("04_kitchen", 2.4, 0, 3.4, -1.45, -0.08),
        ("05_hallway", 8.0, 0, 0, 1.5708, 0.0),
        ("06_stairs", -2.2, 0, 0.4, 0.75, 0.1),
        ("07_landing", -2.0, 1.6, -5.2, 3.1416, 0.25),
        ("08_upper_hall", 8.0, 3.2, 0, 1.5708, 0.0),
        ("09_balcony_down", 0, 3.2, 1.9, 3.1416, -0.55),
        ("10_master", -3.6, 3.2, 4.6, 0.9, -0.1),
        ("11_office", 3.6, 3.2, 4.6, -0.9, -0.1),
        ("12_bedroom2", 2.4, 3.2, -1.6, 0.5, -0.1),
        ("13_backyard", 4.5, 0, -8.8, 3.1416, 0.05),
    ],
    "warehouse": [
        ("01_yard", -8, 0, 26.5, 0.0, 0.03),
        ("02_bay1_in", -12, 0, 15.0, 0.15, 0.0),
        ("03_lane", -11, 0, 0.2, 0.0, 0.02),
        ("04_center", 6, 0, 6, 0.6, 0.03),
        ("05_racks", 9.5, 0, -6.5, 1.5708, 0.05),
        ("06_office_glass", 11, 0, -3.8, -1.5708, 0.0),
        ("07_stair", -8.5, 0, -13.4, 1.5708, 0.25),
        ("08_catwalk_north", 0, 3.2, -15, 1.2, -0.2),
        ("09_catwalk_west", -19, 3.2, -2, -1.5708, -0.2),
        ("10_office_roof", 15.2, 3.2, 2, 2.4, -0.25),
        ("11_hostage", 15.0, 0, -2.6, -2.2, -0.1),
        ("12_office2", 15.0, 0, 2.4, -0.9, -0.05),
        ("13_north_floor", 0, 0, -13, 3.1416, 0.05),
    ],
    "compound": [
        ("01_gate", 0, 0, 24.6, 0.0, 0.03),
        ("02_road", 0, 0, 10, 0.0, 0.04),
        ("03_west_yard", -8, 0, 9, 0.5, 0.0),
        ("04_east_yard", 8, 0, 6, -0.6, 0.0),
        ("05_tower_base", 3.5, 0, -11.5, 0.6, 0.25),
        ("06_tower_top", 0.6, 4.8, -17.5, 3.0, -0.28),
        ("07_command_post", -11, 0, -13.2, 0.75, -0.05),
        ("08_hostage_room", -17.2, 0, -13.4, 0.45, -0.1),
        ("09_garage", 12, 0, -11.5, -0.8, 0.0),
        ("10_guard_shack", -6.6, 0, 17.5, 1.5708, -0.05),
        ("11_shed", 14.8, 0, 17, -1.5708, -0.05),
        ("12_north", 0, 0, -12.5, 0.0, 0.1),
    ],
}
MAPS = sys.argv[1:] or list(VIEWS)


def wait_health():
    for _ in range(80):
        try:
            with urllib.request.urlopen(f"{BASE}/api/health", timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    raise RuntimeError("Server did not become healthy")


def wait_frames(page, n=4):
    page.evaluate(f"() => new Promise(r => {{ let i=0; const f=()=>{{ if(++i>={n}) r(); else requestAnimationFrame(f); }}; requestAnimationFrame(f); }})")


report = {}
try:
    wait_health()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/opt/google/chrome/chrome",
            headless=True,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox", "--disable-dev-shm-usage"],
        )
        for mid in MAPS:
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
            room = "M" + mid[:4].upper()
            page.goto(f"{BASE}/?debug=1&callsign=TEST&room={room}&map={mid}&autodeploy=1&nolock=1", wait_until="domcontentloaded")
            ok = False
            for _ in range(120):
                if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                    ok = True
                    break
                time.sleep(0.25)
            info = page.evaluate("() => { const g = window.__breachcam?.game; return g ? { mode: g.mode, map: g.map.name, room: g.roomCode, spawn: [g.pos.x, g.pos.y, g.pos.z], hostage: g.map.hostage.pos } : null; }")
            print(mid, "match started:", ok, info, flush=True)
            time.sleep(5)  # let the real models load
            page.evaluate("() => { window.__breachcam.game.debugFreeze = true; }")
            for (name, x, y, z, yaw, pitch) in VIEWS[mid]:
                page.evaluate("""([x, y, z, yaw, pitch]) => {
                    const g = window.__breachcam.game;
                    g.place([x, y, z], yaw);
                    g.pitch = pitch;
                    g.prevYaw = yaw; g.prevPitch = pitch;
                    if (g.turnVel) g.turnVel.set(0, 0);
                    g.eyeY = 1.62;
                }""", [x, y, z, yaw, pitch])
                time.sleep(0.35)
                wait_frames(page, 3)
                page.screenshot(path=f"{SHOTS}/{mid}_{name}.png")
            # draw calls / triangles for one whole frame (world + viewmodel + post passes)
            page.evaluate("() => { const i = window.__breachcam.game.renderer.info; i.autoReset = false; i.reset(); }")
            wait_frames(page, 2)
            stats = page.evaluate("""() => { const g = window.__breachcam.game; const i = g.renderer.info; const r = { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, levelChildren: g.level.group.children.length }; i.autoReset = true; return r; }""")
            report[mid] = {"started": ok, "info": info, "stats": stats, "errors": errors}
            print(mid, "stats", stats, "errors", errors[:5], flush=True)
            ctx.close()
        browser.close()
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
    for suffix in ("", "-wal", "-shm"):
        try:
            os.remove(DB_PATH + suffix)
        except FileNotFoundError:
            pass
print(json.dumps(report, indent=1))
