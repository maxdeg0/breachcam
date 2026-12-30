# Browser check for the redesigned interface: boots the built server on a spare port with a temp DB and drives
# headless Chrome through the main menu → multiplayer → match → mobile, saving a handful of screenshots to
# shots/18_ui/ and checking that the layout blocks never overlap or leave the viewport.
# Usage: python3 scripts/verify-ui.py      (run `npm run build` first)
import os, socket, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

PORT = 3470 + os.getpid() % 200  # a spare port for this run only
BASE = f"http://127.0.0.1:{PORT}"
DB_PATH = f"/tmp/breachcam_ui_{os.getpid()}.db"
LOG_PATH = f"/tmp/breachcam_ui_{os.getpid()}.log"
SHOTS = "/workspace/bodycam_fps/shots/18_ui"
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
env["TDM_KILL_LIMIT"] = "40"
env["ENEMY_DAMAGE_SCALE"] = "0.1"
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


RECTS = """(sels) => sels.flatMap((s) => [...document.querySelectorAll(s)]
  .filter((e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0)
  .map((e) => { const r = e.getBoundingClientRect(); return { s, x: r.x, y: r.y, w: r.width, h: r.height, clip: e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible' }; }))"""


def layout(pg, label, sels, scroll_ok=False):
    """No two blocks overlap, none leaves the viewport (or the scrolled page), no block clips its own text."""
    vw, vh = pg.evaluate("[innerWidth, innerHeight]")
    rects = pg.evaluate(RECTS, sels)
    bad = []
    for i, a in enumerate(rects):
        if a["clip"]:
            bad.append(f"{a['s']} clips its text")
        if a["x"] < -1 or a["y"] < -1 or a["x"] + a["w"] > vw + 1 or (a["y"] + a["h"] > vh + 1 and not scroll_ok):
            bad.append(f"{a['s']} outside the viewport ({int(a['x'])},{int(a['y'])} {int(a['w'])}x{int(a['h'])} of {vw}x{vh})")
        for b in rects[i + 1:]:
            ox = min(a["x"] + a["w"], b["x"] + b["w"]) - max(a["x"], b["x"])
            oy = min(a["y"] + a["h"], b["y"] + b["h"]) - max(a["y"], b["y"])
            if ox > 2 and oy > 2:
                bad.append(f"{a['s']} overlaps {b['s']} ({int(ox)}x{int(oy)} px)")
    check(f"{label}: blocks do not overlap, clip or leave the screen", not bad, "; ".join(bad[:6]))


def main():
    check("server boots", wait_health())
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/opt/google/chrome/chrome",
            headless=True,
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox", "--disable-dev-shm-usage"],
        )
        try:
            ctx = browser.new_context(viewport={"width": 1280, "height": 720})
            a = ctx.new_page()
            a.on("pageerror", lambda e: errors.append(f"desktop: {e}"))
            a.goto(f"{BASE}/?nolock=1&debug=1&callsign=ALPHA", wait_until="domcontentloaded")
            a.wait_for_function("document.getElementById('m-conn').classList.contains('online')", timeout=60000)
            a.wait_for_function("document.fonts.status === 'loaded' && document.fonts.check('40px \"Bebas Neue\"')", timeout=30000)
            a.wait_for_timeout(5000)  # let the backdrop stream its textures and the operator model arrive
            check("main menu uses the self-hosted display font", a.evaluate("document.fonts.check('40px \"Bebas Neue\"') && document.fonts.check('14px \"IBM Plex Mono\"') && document.fonts.check('600 16px \"Barlow Condensed\"')"))
            check("main menu: first-person rifle and HUD are hidden", a.evaluate("(() => { const g = window.__breachcam.game; return g.mode === 'lobby' && !g.view.root.visible && document.getElementById('hud').classList.contains('hidden') && !!g.menuOp && g.menuOp.root.visible; })()"))
            check("main menu: MULTIPLAYER is as large as PLAY MISSIONS and shows the live count", a.evaluate("(() => { const m = document.getElementById('m-multi').getBoundingClientRect(); const p = document.getElementById('m-missions').getBoundingClientRect(); return Math.abs(m.height - p.height) < 2 && m.width > 300 && /\\d+ PLAYERS? ONLINE/.test(document.getElementById('m-multi-online').textContent); })()"))
            layout(a, "main menu", [".menu-home .top", ".nav", ".opcard", ".menu-foot"])
            a.screenshot(path=f"{SHOTS}/01_main_menu.png")

            a.click("#m-multi")
            a.wait_for_function("document.getElementById('l-online').textContent.includes('1 PLAYER')", timeout=20000)
            a.click("#l-quick")
            a.wait_for_function("document.getElementById('l-roomcode').textContent !== '-----'", timeout=20000)
            a.wait_for_timeout(1500)
            layout(a, "multiplayer", [".top", ".mp-setup", ".mp-rooms"], scroll_ok=True)
            a.screenshot(path=f"{SHOTS}/02_multiplayer.png")
            code = a.inner_text("#l-roomcode")

            # campaign + settings + records: geometry only (no extra screenshots)
            a.evaluate("window.__breachcam.game.frame = () => {}")  # pause the 3D feed while the menus are checked
            a.click("#l-back")
            a.click("#m-missions")
            a.wait_for_function("document.querySelectorAll('#c-missions .cm').length === 3", timeout=20000)
            layout(a, "campaign", [".top", ".camp-level", ".camp-list", ".camp-brief"], scroll_ok=True)
            a.click("#c-back")
            a.click("#m-records")
            a.wait_for_timeout(800)
            layout(a, "records", [".records .top", ".rec-board", ".rec-matches"], scroll_ok=True)
            a.click("#m-records-back")
            a.click("#m-nav-settings")
            a.wait_for_timeout(300)
            layout(a, "settings", [".dlg-head", ".dlg-body .set"], scroll_ok=True)
            check("settings: sensitivity, master / music / SFX, mute and graphics quality are present", a.evaluate("['set-sens', 'set-master', 'set-music', 'set-sfx'].every((id) => !!document.getElementById(id)) && document.querySelectorAll('input[name=set-quality]').length === 3 && !!document.querySelector('.set-mute')"))
            a.keyboard.press("Escape")
            a.evaluate("(() => { const g = window.__breachcam.game; delete g.frame; })()")

            a.click("#m-multi")
            a.click("#l-deploy")
            a.wait_for_function("!document.getElementById('loading').classList.contains('hidden')", timeout=15000)
            a.wait_for_timeout(700)
            layout(a, "loading", [".ld-top", ".ld-main", ".ld-foot"])
            check("loading screen shows the map still, name, details, a tip and a progress bar", a.evaluate("(() => { const b = document.getElementById('ld-bg').style.backgroundImage; return /\\/assets\\/maps\\/[a-z_]+\\.jpg/.test(b) && document.getElementById('ld-title').textContent.length > 2 && document.querySelectorAll('#ld-lines > div').length >= 3 && document.getElementById('ld-tip').textContent.length > 20 && parseFloat(document.getElementById('ld-fill').style.width) > 5; })()"))
            a.wait_for_function("window.__breachcam.game.mode === 'match'", timeout=90000)
            a.wait_for_function("document.getElementById('loading').classList.contains('hidden')", timeout=20000)
            a.wait_for_timeout(2000)  # before the bots reach the spawn: a live operator, not a death screen
            a.evaluate("""(() => {
              const h = window.__breachcam.hud;
              h.feed('<b class="ally">ALPHA</b> ▸ <span class="enemy">RAVEN</span><span class="hs">◎</span>');
              h.feed('<b>HOSTILE</b> ▸ <span class="ally">BRAVO</span>');
              h.hitmarker(true); h.damageFrom(1.1); h.setVignette(0.45);
              const st = document.createElement('style'); st.id = 'freeze'; st.textContent = '*{animation-play-state:paused!important;animation-delay:-0.2s!important}.dmg.on{opacity:1!important;transition:none!important}'; document.head.append(st);
            })()""")
            a.wait_for_timeout(600)
            check("HUD: the kill marker is drawn (red), the plain hit marker is not", a.evaluate("(() => { const k = getComputedStyle(document.querySelector('#h-hit .hm-kill')); const h = getComputedStyle(document.querySelector('#h-hit .hm-hit')); return Number(k.opacity) > 0.9 && k.display !== 'none' && getComputedStyle(document.querySelector('#h-hit .hm-kill path')).stroke === 'rgb(255, 77, 61)' && (h.display === 'none' || Number(h.opacity) < 0.1); })()"))
            layout(a, "HUD", [".hud-tl", ".hud-tr", ".hud-bl", ".hud-br", ".hud-top", ".hud-bc", ".hud-c .cross"])
            check("HUD: compass, ammo, health, objective, timer, kill feed, hit / kill marker and damage indicator are on screen", a.evaluate("(() => { const on = (s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; }; return ['.compass', '.hud-br', '.hud-bl', '.hud-tl', '#h-tdm', '#h-feed .fd', '#h-hit .hm-kill', '#h-dmg', '#h-vig', '#h-cross'].every(on); })()"))
            a.screenshot(path=f"{SHOTS}/03_hud.png")
            a.evaluate("document.getElementById('freeze').remove()")
            a.evaluate("document.getElementById('pause').classList.remove('hidden')")
            a.wait_for_timeout(300)
            layout(a, "pause", [".pause-box"])
            a.evaluate("document.getElementById('pause').classList.add('hidden')")
            a.evaluate("window.__breachcam.game.frame = () => {}")  # one software-GL page at a time

            # ---------------------------------------------------------------- mobile (touch)
            mctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                is_mobile=True,
                has_touch=True,
                user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
            )
            m = mctx.new_page()
            m.on("pageerror", lambda e: errors.append(f"mobile: {e}"))
            m.goto(f"{BASE}/?nolock=1&debug=1&callsign=BRAVO", wait_until="domcontentloaded")
            m.wait_for_function("document.getElementById('m-conn').classList.contains('online')", timeout=60000)
            m.wait_for_timeout(4000)
            check("mobile: touch layout is detected", m.evaluate("document.documentElement.classList.contains('touch-device')"))
            layout(m, "mobile portrait menu", [".menu-home .top", ".nav", ".opcard", ".menu-foot"], scroll_ok=True)
            m.screenshot(path=f"{SHOTS}/04_mobile_menu.png")

            m.set_viewport_size({"width": 844, "height": 390})
            m.goto(f"{BASE}/?room={code}&nolock=1&debug=1&callsign=BRAVO", wait_until="domcontentloaded")
            m.wait_for_function("window.__breachcam && window.__breachcam.game.mode === 'match'", timeout=120000)
            m.wait_for_timeout(1500)
            m.tap("#touch-start")
            m.wait_for_function("!document.getElementById('touch-controls').classList.contains('hidden')", timeout=10000)
            m.evaluate("window.__breachcam.hud.feed('<b class=\"ally\">ALPHA</b> ▸ <span class=\"enemy\">RAVEN</span>'); window.__breachcam.hud.feed('<b>HOSTILE</b> ▸ <span class=\"ally\">BRAVO</span>'); window.__breachcam.hud.feed('<b class=\"ally\">BRAVO</b> ▸ <span class=\"enemy\">NOMAD</span>')")
            m.wait_for_timeout(1200)
            layout(m, "mobile landscape HUD", [".hud-tl", ".hud-tr", ".hud-bl", ".hud-br", ".hud-top", "#touch-joy", ".touch-actions", "#touch-menu", ".sbbtn"])
            m.screenshot(path=f"{SHOTS}/05_mobile_hud.png")
            m.tap("#touch-menu")
            m.wait_for_function("!document.getElementById('pause').classList.contains('hidden')", timeout=5000)
            layout(m, "mobile pause", [".pause-box"], scroll_ok=True)
            m.tap("#pause-resume")
            m.wait_for_function("document.getElementById('pause').classList.contains('hidden')", timeout=5000)
            check("mobile: RESUME FEED closes the pause menu", True)
            mctx.close()
            ctx.close()
            check("no page errors", len(errors) == 0, errors[:5])
        except Exception as err:  # noqa: BLE001
            check("browser run completed", False, repr(err))
            print("page errors:", errors[:8])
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
print("UI BROWSER CHECK PASSED" if failures == 0 else f"UI BROWSER CHECK FAILED ({failures})")
sys.exit(0 if failures == 0 else 1)
