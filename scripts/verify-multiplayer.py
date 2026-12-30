# Browser check for the multiplayer screens: boots the built server on a spare port with a temp DB and
# drives headless Chrome through the main menu → multiplayer → invite link → team deathmatch → co-op.
# Usage: python3 scripts/verify-multiplayer.py      (run `npm run build` first)
import os, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

import socket

PORT = 3460 + os.getpid() % 300  # a spare port for this run only
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = f"/tmp/breachcam_mp_browser_{os.getpid()}.db"
LOG_PATH = f"/tmp/breachcam_mp_browser_{os.getpid()}.log"
SHOTS = "/workspace/bodycam_fps/shots/17_multiplayer"
os.makedirs(SHOTS, exist_ok=True)
for suffix in ("", "-wal", "-shm"):
    try:
        os.remove(DB_PATH + suffix)
    except FileNotFoundError:
        pass

with socket.socket() as probe:  # never start on top of something that is already listening
    if probe.connect_ex(("127.0.0.1", PORT)) == 0:
        print(f"port {PORT} is already in use")
        sys.exit(2)

env = os.environ.copy()
env["PORT"] = str(PORT)
env["BREACHCAM_DB"] = DB_PATH
env["TDM_KILL_LIMIT"] = "4"
env["ENEMY_DAMAGE_SCALE"] = "0.3"
log_file = open(LOG_PATH, "w")
srv = subprocess.Popen(["node", "dist/server/server/index.js"], cwd="/workspace/bodycam_fps", env=env, stdout=log_file, stderr=subprocess.STDOUT)

failures = 0
errors = []


def check(label, ok, detail=""):
    global failures
    print(f"{'  ✓' if ok else '  ✗'} {label}{' — ' + str(detail) if detail else ''}")
    if not ok:
        failures += 1


def wait_health():
    for _ in range(80):
        try:
            with urllib.request.urlopen(BASE + "/api/health", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(0.25)
    return False


def main():
    check("server boots", wait_health())
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/opt/google/chrome/chrome",
            headless=True,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox", "--disable-dev-shm-usage"],
        )

        pages = {}

        def page(name):
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            pg = ctx.new_page()
            pg.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
            pages[name] = pg
            return pg

        def pause(pg):
            """Stop a page's 3D rendering (software GL is slow: only one page renders at a time)."""
            pg.evaluate("(() => { const g = window.__breachcam.game; if (!g.__paused) { g.__paused = true; g.frame = () => {}; } })()")

        def resume(pg):
            pg.evaluate("(() => { const g = window.__breachcam.game; if (g.__paused) { delete g.frame; g.__paused = false; } })()")

        try:
            a = page("A")
            a.goto(f"{BASE}/?nolock=1&debug=1&callsign=ALPHA", wait_until="domcontentloaded")
            a.wait_for_selector("#m-multi", timeout=30000)
            a.wait_for_function("document.getElementById('m-conn').classList.contains('online')", timeout=20000)
            box = a.locator("#m-multi").bounding_box()
            check("main menu has PLAY MISSIONS and a large MULTIPLAYER button", a.is_visible("#m-missions") and a.is_visible("#m-multi") and box["height"] >= 60, f"{int(box['width'])}x{int(box['height'])} px")
            a.screenshot(path=f"{SHOTS}/01_main_menu.png")

            a.click("#m-multi")
            a.wait_for_function("document.getElementById('l-online').textContent.includes('1 PLAYER')", timeout=15000)
            check("multiplayer screen shows the players-online count", "1 PLAYER ONLINE" in a.inner_text("#l-online"))
            a.screenshot(path=f"{SHOTS}/02_multiplayer.png")

            a.click("#l-quick")
            a.wait_for_function("document.getElementById('l-roomcode').textContent !== '-----'", timeout=15000)
            code = a.inner_text("#l-roomcode")
            check("quick match opens a room filled with labelled bots", a.locator("#l-roster .op.bot").count() == 7 and a.locator("#l-roster .team").count() == 2, f"room {code}")
            a.click("#l-invite")
            a.wait_for_timeout(400)
            link = a.input_value("#l-invlink")
            msg = a.inner_text("#l-invmsg")
            check("INVITE copies a link built from the current origin", link == f"{BASE}/?room={code}" and ("COPIED" in msg or "CTRL+C" in msg), f"{link} · {msg}")
            a.screenshot(path=f"{SHOTS}/03_room_invite.png")
            pause(a)

            b = page("B")
            b.goto(link + "&nolock=1&debug=1&callsign=BRAVO", wait_until="domcontentloaded")
            b.wait_for_function(f"document.getElementById('l-roomcode').textContent === '{code}'", timeout=90000)
            a.wait_for_function("document.querySelectorAll('#l-rooms .room').length === 1", timeout=15000)
            room_text = a.inner_text("#l-rooms .room")
            check("the invite link joins that room; the list shows humans, bots and status", "2/4 HUMANS" in room_text and "6 BOTS" in room_text and "TEAM DEATHMATCH" in room_text, room_text.replace("\n", " "))
            b.screenshot(path=f"{SHOTS}/04_joined_via_invite.png")
            pause(b)

            c = page("C")
            c.goto(f"{BASE}/?room=ZZZZZ&nolock=1&callsign=CHARLIE", wait_until="domcontentloaded")
            c.wait_for_function("document.getElementById('l-err').textContent.length > 10", timeout=90000)
            check("a missing room shows a clear error", "not found" in c.inner_text("#l-err"), c.inner_text("#l-err"))
            c.screenshot(path=f"{SHOTS}/05_missing_room.png")
            c.close()

            resume(a)
            a.click("#l-deploy")
            a.wait_for_function("window.__breachcam.game.mode === 'match'", timeout=60000)
            b.wait_for_function("window.__breachcam.game.mode === 'match'", timeout=60000)
            time.sleep(1.2)  # the squad is still standing at the spawn: name tags above their heads
            a.screenshot(path=f"{SHOTS}/06a_spawn_tags.png")
            tags = a.evaluate("[...document.querySelectorAll('canvas')].length")
            time.sleep(5)
            st = a.evaluate("(() => { const g = window.__breachcam.game; return { ops: g.ops.size, team: g.myTeam, bar: document.getElementById('h-tdm').textContent }; })()")
            check("team deathmatch runs with 6 bots and a team score bar", st["ops"] == 7 and "BLUE" in st["bar"] and "RED" in st["bar"], st["bar"])
            a.screenshot(path=f"{SHOTS}/06_tdm_match.png")
            a.keyboard.down("Tab")
            a.wait_for_function("!document.getElementById('h-sb').classList.contains('hidden')", timeout=15000)
            time.sleep(1.5)
            sb = a.inner_text("#h-sb")
            check("holding Tab shows the live scoreboard with both teams", "BLUE TEAM" in sb and "RED TEAM" in sb and "[BOT]" in sb)
            a.screenshot(path=f"{SHOTS}/07_scoreboard.png")
            a.keyboard.up("Tab")
            pause(a)

            d = page("D")
            d.goto(link + "&nolock=1&debug=1&callsign=DELTA", wait_until="domcontentloaded")
            d.wait_for_function("window.__breachcam && window.__breachcam.game.mode === 'match'", timeout=120000)
            check("an invite link joins a match that is already running", d.evaluate("window.__breachcam.game.ops.size") >= 7)
            d.close()

            resume(a)
            a.wait_for_function("!document.getElementById('results').classList.contains('hidden')", timeout=240000)
            time.sleep(1.5)
            res = a.inner_text("#results")
            check("the round ends with a scoreboard and a rematch button", a.is_visible("#r-rematch") and ("TEAM WINS" in res or "DRAW" in res), res.split("\n")[0])
            a.screenshot(path=f"{SHOTS}/08_round_end.png")
            a.close()
            b.close()

            e = page("E")
            e.goto(f"{BASE}/?nolock=1&debug=1&callsign=ECHO", wait_until="domcontentloaded")
            e.wait_for_selector("#m-multi", timeout=30000)
            e.click("#m-multi")
            e.click("#l-modes [data-mode='coop']")
            e.click("#l-quick")
            e.wait_for_function("document.getElementById('l-roomcode').textContent !== '-----'", timeout=15000)
            check("co-op room: human + 3 allied bots", e.locator("#l-roster .op.bot").count() == 3)
            e.click("#l-deploy")
            e.wait_for_function("window.__breachcam.game.mode === 'match'", timeout=60000)
            time.sleep(5)
            co = e.evaluate("(() => { const g = window.__breachcam.game; return { ops: g.ops.size, enemies: g.enemies.size, mission: !!g.mission }; })()")
            check("co-op match: allied bots, hostiles and the objective tracker", co["ops"] == 3 and co["enemies"] >= 5 and co["mission"], co)
            e.screenshot(path=f"{SHOTS}/09_coop_match.png")
            e.close()

            check("no page errors", len(errors) == 0, errors[:5])
        except Exception as err:  # noqa: BLE001
            check("browser run completed", False, repr(err))
            print("page errors:", errors[:8])
            for name, pg in pages.items():
                if not pg.is_closed():
                    try:
                        pg.screenshot(path=f"{SHOTS}/fail_{name}.png")
                        print(name, "url", pg.url, "| err:", pg.evaluate("document.getElementById('l-err')?.textContent || ''"), "| conn:", pg.evaluate("document.getElementById('snd-conn')?.textContent || ''"), "| room:", pg.evaluate("document.getElementById('l-roomcode')?.textContent || ''"))
                    except Exception as inner:  # noqa: BLE001
                        print(name, "could not be inspected:", repr(inner))
        finally:
            browser.close()


try:
    main()
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
    log_file.close()
    for path in [DB_PATH + s for s in ("", "-wal", "-shm")]:
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
    if failures:
        print("--- server log ---\n" + open(LOG_PATH).read()[-3000:])
print("MULTIPLAYER BROWSER CHECK PASSED" if failures == 0 else f"MULTIPLAYER BROWSER CHECK FAILED ({failures})")
sys.exit(0 if failures == 0 else 1)
