# Browser check for the upgraded Compound (step 15): boots the built server on a spare port with a temp
# database, joins a room on the compound map through the ?map= URL automation, waits for the real
# models and textures, then reports console errors and frame statistics.
# Usage: python3 scripts/capture_compound_env.py [--shots 01_road,02_west_yard,...]
# Screenshots are optional; without --shots nothing is captured.
import json, os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3145
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = "/tmp/breachcam_env_test.db"
SHOTS = "/workspace/bodycam_fps/shots/15_environment"
os.makedirs(SHOTS, exist_ok=True)
for suffix in ("", "-wal", "-shm"):
    try:
        os.remove(DB_PATH + suffix)
    except FileNotFoundError:
        pass

args = sys.argv[1:]
want = args[args.index("--shots") + 1].split(",") if "--shots" in args else []
MAP = args[args.index("--map") + 1] if "--map" in args else "compound"

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH
env["ENEMY_DAMAGE_SCALE"] = "0"
srv = subprocess.Popen(["node", "dist/server/server/index.js"], cwd="/workspace/bodycam_fps", env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

# (name, x, y, z, yaw, pitch): yaw 0 looks toward -Z (north), +yaw turns left (west)
VIEWS = [
    ("01_road", 0.6, 0, 23.6, 0.0, 0.03),
    ("02_west_yard", -7, 0, 9.5, 0.45, 0.02),
    ("03_east_yard", 7, 0, 8.5, -0.75, 0.03),
    ("04_tower_top", 0.6, 4.8, -17.5, 3.0, -0.3),
    ("05_apron", -8.2, 0, -11.0, -1.05, 0.06),
    ("06_gate", 3.5, 0, 14.0, 3.0, 0.04),
]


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
        ctx = browser.new_context(viewport={"width": 960, "height": 540})
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append("console: " + m.text) if m.type in ("error", "warning") else None)
        room = "ENV15"
        page.goto(f"{BASE}/?debug=1&callsign=TEST&room={room}&map={MAP}&autodeploy=1&nolock=1", wait_until="domcontentloaded")
        ok = False
        for _ in range(160):
            if page.evaluate("() => window.__breachcam?.game?.mode") == "match":
                ok = True
                break
            time.sleep(0.25)
        info = page.evaluate("() => { const g = window.__breachcam?.game; return g ? { mode: g.mode, map: g.map.name, room: g.roomCode, spawn: [g.pos.x, g.pos.y, g.pos.z] } : null; }")
        print("match started:", ok, info, flush=True)
        time.sleep(12)  # let the real models and textures load
        page.evaluate("() => { window.__breachcam.game.debugFreeze = true; }")
        for (name, x, y, z, yaw, pitch) in VIEWS:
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
            if name in want:
                page.screenshot(path=f"{SHOTS}/compound_{name}.png")
        page.evaluate("() => { const i = window.__breachcam.game.renderer.info; i.autoReset = false; i.reset(); }")
        wait_frames(page, 2)
        stats = page.evaluate("""() => { const g = window.__breachcam.game; const i = g.renderer.info; const r = { calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures, levelChildren: g.level.group.children.length }; i.autoReset = true; return r; }""")
        # what the level is made of: merged prop meshes, instanced model batches, visible stand-ins
        parts = page.evaluate("""() => { const g = window.__breachcam.game.level.group; const out = { instanced: 0, instancedTris: 0, hiddenStandIns: 0, meshes: 0 }; g.traverse(o => { if (o.isInstancedMesh) { out.instanced++; out.instancedTris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * o.count; } else if (o.isMesh) { out.meshes++; if (o.name.startsWith('props:x:') && !o.visible) out.hiddenStandIns++; } }); return out; }""")
        # the same frame without the weapon-light shadow pass, to see what the shadow pass costs
        page.evaluate("() => { const g = window.__breachcam.game; g.spot.castShadow = false; const i = g.renderer.info; i.autoReset = false; i.reset(); }")
        wait_frames(page, 2)
        stats["trisNoSpotShadow"] = page.evaluate("() => { const g = window.__breachcam.game; const i = g.renderer.info; const t = i.render.triangles; i.autoReset = true; g.spot.castShadow = true; return t; }")
        report = {"started": ok, "info": info, "stats": stats, "parts": parts, "errors": errors[:12]}
        print("stats", stats, "parts", parts, "errors", errors[:12], flush=True)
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
