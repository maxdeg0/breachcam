#!/usr/bin/env python3
"""Browser check for the audio step: starts the built server on :3141 with a temporary database,
then drives WebKit and Chromium through unlock -> menu music -> settings -> match -> radio.

Run after `npm run build`:  python3 scripts/verify-audio.py [--shots DIR]
"""
import json
import os
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

PORT = 3141
BASE = f"http://127.0.0.1:{PORT}"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = f"/tmp/breachcam-audio-{os.getpid()}.db"
SHOTS = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")

failures = []


def check(name, ok, detail=""):
    print(f"  {'✓' if ok else '✗'} {name}{' — ' + str(detail) if detail else ''}")
    if not ok:
        failures.append(name)


def wait_for(page, expr, timeout=8.0, step=0.15):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        last = page.evaluate(expr)
        if last:
            return last
        time.sleep(step)
    return last


def dbg(page):
    return page.evaluate("window.__breachcam.audio.debug()")


def launch(launcher):
    # Playwright's own Chromium build is not installed here: use the system Chrome when present.
    if launcher.name == "chromium" and os.path.exists(CHROME):
        return launcher.launch(headless=True, executable_path=CHROME)
    return launcher.launch(headless=True)


def probe_audio(pw, launcher):
    """True when this browser build can actually start an AudioContext on this machine."""
    browser = launch(launcher)
    try:
        page = browser.new_page()
        page.set_content("<button id=b>go</button><script>window.ctx=null;document.getElementById('b').addEventListener('click',()=>{const AC=window.AudioContext||window.webkitAudioContext;window.ctx=new AC();const p=window.ctx.resume();if(p&&p.catch)p.catch(e=>{window.err=String(e)});});</script>")
        page.click("#b")
        page.wait_for_timeout(1000)
        return page.evaluate("window.ctx && window.ctx.state === 'running'"), page.evaluate("window.err || window.ctx && window.ctx.state")
    finally:
        browser.close()


def run(pw, name, launcher):
    ok, why = probe_audio(pw, launcher)
    print(f"\n=== {name} ===")
    if not ok:
        print(f"  ! no audio output device for this browser build ({why}); playback checks are skipped, the rest still runs")
    browser = launch(launcher)
    page = browser.new_page(viewport={"width": 1280, "height": 760})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "AudioContext" not in m.text else None)
    try:
        page.goto(f"{BASE}/?debug=1&nolock=1&callsign=AUDIO1", wait_until="load")
        page.wait_for_function("window.__breachcam && window.__breachcam.net.ready", timeout=8000)
        check("no AudioContext before the first gesture", dbg(page)["state"] == "none", dbg(page)["state"])

        # first interaction anywhere on the page unlocks audio and starts the menu music
        page.mouse.click(640, 700)
        if ok:
            st = wait_for(page, "(() => { const d = window.__breachcam.audio.debug(); return d.state === 'running' && d.musicRms > 0.002 && (d.loops.music_menu || 0) > 0.05 ? d : null; })()", 10)
            check("AudioContext running after a click", bool(st) and st["state"] == "running", st and st["state"])
            check("menu music is audible (music bus RMS > 0)", bool(st) and st["musicRms"] > 0.002, st and round(st["musicRms"], 4))
            check("menu music loop is up", bool(st) and st["loops"].get("music_menu", 0) > 0.05, st and st["loops"])
            check("no audio file failed to load", not st or not st["failed"], st and st["failed"])
        else:
            st = wait_for(page, "(() => { const d = window.__breachcam.audio.debug(); return d.unlockAttempts > 0 ? d : null; })()", 5)
            check("unlock ran inside the gesture (context created, device missing)", bool(st) and st["state"] == "suspended" and not st["lastError"], st and (st["state"], st["lastError"]))
            # the realtime context cannot decode while it is stuck suspended, so decode offline instead
            dec = page.evaluate("""async () => {
                const r = await fetch('assets/audio/music_menu.mp3'); const d = await r.arrayBuffer();
                const oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 44100, 44100);
                return await new Promise((res) => { oc.decodeAudioData(d, (b) => res({ ok: true, seconds: b.duration, channels: b.numberOfChannels }), (e) => res({ ok: false, err: String(e) })); setTimeout(() => res({ ok: false, err: 'timeout' }), 8000); });
            }""")
            # informational: this WebKit build ships without GStreamer audio plugins, so decoding may hang here too
            print(f"  · offline MP3 decode in this WebKit build: {dec}")
            check("no audio file failed to load", bool(st) and not st["failed"], st and st["failed"])

        # UI sounds: hover + click do not throw
        page.hover("#l-play")
        page.click("#l-create")
        page.wait_for_timeout(200)

        # settings dialog: focus, sliders, persistence
        page.click("#snd-settings")
        check("settings dialog opens with focus inside", page.evaluate("document.getElementById('settings').contains(document.activeElement)"))
        page.evaluate("(() => { const el = document.getElementById('set-music'); el.value = '25'; el.dispatchEvent(new Event('input', { bubbles: true })); })()")
        vol = dbg(page)["volumes"]
        stored = page.evaluate("JSON.parse(localStorage.getItem('breachcam.audio.v1'))")
        check("music slider changes the volume and persists", abs(vol["music"] - 0.25) < 1e-6 and abs(stored["music"] - 0.25) < 1e-6, vol)
        page.keyboard.press("Escape")
        check("Escape closes the dialog and restores focus", page.evaluate("document.getElementById('settings').classList.contains('hidden') && document.activeElement.id === 'snd-settings'"))
        page.evaluate("window.__breachcam.audio.setVolumes({ music: 0.7 })")

        # credits dialog
        page.click("#snd-credits")
        body = page.inner_text("#credits-body")
        check("credits dialog lists audio, voice and fonts", all(k in body for k in ["make_audio.py", "en-US-GuyNeural", "Fonts"]))
        page.click("#credits-close")

        if ok:
            # mute toggle on the main menu
            page.click("#snd-mute")
            quiet = wait_for(page, "(() => { const d = window.__breachcam.audio.debug(); return d.volumes.muted && d.outRms < 0.0005 ? d : null; })()", 3)
            check("mute toggle silences the output", bool(quiet), quiet and round(quiet["outRms"], 5))
            page.click("#snd-mute")
            check("unmute brings the music back", bool(wait_for(page, "window.__breachcam.audio.debug().outRms > 0.002", 4)))

        if SHOTS:
            os.makedirs(SHOTS, exist_ok=True)
            page.screenshot(path=f"{SHOTS}/{name}_lobby.png")

        # deploy into a match
        page.click("#l-play")
        if ok:
            st = wait_for(page, "(() => { const g = window.__breachcam.game, d = window.__breachcam.audio.debug(); return g.mode === 'match' && d.loops.music_combat > 0.05 && d.loops.amb_safehouse > 0.05 && (d.loops.music_menu || 0) < 0.02 ? d : null; })()", 20)
            check("match: combat music + map ambience crossfade in, menu music out", bool(st), st and st["loops"])
            check("match scene + reverb", bool(st) and st["scene"] == "compound_v1" and st["reverb"] == "apartment", st and (st["scene"], st["reverb"]))
            st = wait_for(page, "(() => { const d = window.__breachcam.audio.debug(); return d.radio === 'start_safehouse' && d.duck < 0.6 ? d : null; })()", 8)
            check("mission-start radio line plays and ducks the music", bool(st), st and (st["radio"], st["duck"]))
            print("    radio state:", {k: dbg(page)[k] for k in ("radio", "radioQueue", "duck", "outRms")})
            sub = page.inner_text("#radio-sub") if page.is_visible("#radio-sub") else ""
            check("radio subtitle is visible", "breach" in sub.lower() or "control" in sub.lower(), sub[:60])
        else:
            st = wait_for(page, "(() => { const g = window.__breachcam.game, d = window.__breachcam.audio.debug(); return g.mode === 'match' && d.scene === 'compound_v1' && d.reverb === 'apartment' ? d : null; })()", 20)
            check("match: scene switches to the map profile", bool(st), st and (st["scene"], st["reverb"]))
        if SHOTS:
            page.screenshot(path=f"{SHOTS}/{name}_match.png")

        if ok:
            # radio queue: no overlap, urgent replaces a normal line
            q = page.evaluate("(() => { const a = window.__breachcam.audio; a.stopRadio(); a.radio('time'); a.radio('clear'); a.radio('locate_hostage'); a.radio('clear'); const d = a.debug(); return { radio: d.radio, queue: d.radioQueue }; })()")
            check("radio never overlaps: lines queue behind the current one, duplicates drop", q["radio"] == "time" and q["queue"] == ["clear", "locate_hostage"], q)
            q = page.evaluate("(() => { const a = window.__breachcam.audio; a.radio('urgent'); const d = a.debug(); return { radio: d.radio, queue: d.radioQueue }; })()")
            check("an urgent line replaces the current transmission and the queue", q["radio"] == "urgent" and q["queue"] == [], q)
            page.evaluate("window.__breachcam.audio.stopRadio()")

            # gunshots, footsteps
            page.mouse.move(640, 380)
            page.mouse.down()
            page.wait_for_timeout(450)
            page.mouse.up()
            page.keyboard.down("KeyW")
            shot = wait_for(page, "(() => { const d = window.__breachcam.audio.debug(); return d.voices > 0 && d.outRms > 0.01 ? d : null; })()", 4)
            page.keyboard.up("KeyW")
            check("gunshots + footsteps produce sound", bool(shot), shot and (shot["voices"], round(shot["outRms"], 3)))
            check("rifle and footstep samples decoded", all(k in dbg(page)["loaded"] for k in ["rifle_1", "rifle_2", "rifle_3", "rifle_enemy", "step_wood_1", "step_concrete_1"]))
        check("no page errors", not errors, errors[:3])
    finally:
        browser.close()


def main():
    env = dict(os.environ, PORT=str(PORT), HOST="127.0.0.1", BREACHCAM_DB=DB, ENEMY_DAMAGE_SCALE="0")
    srv = subprocess.Popen(["node", "dist/server/server/index.js"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        for _ in range(60):
            try:
                if json.load(urllib.request.urlopen(f"{BASE}/api/health", timeout=1)).get("status") == "ok":
                    break
            except Exception:
                time.sleep(0.2)
        with sync_playwright() as pw:
            run(pw, "webkit", pw.webkit)
            run(pw, "chromium", pw.chromium)
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=5)
        except subprocess.TimeoutExpired:
            srv.kill()
        for suffix in ("", "-wal", "-shm"):
            try:
                os.remove(DB + suffix)
            except FileNotFoundError:
                pass
    print(f"\n{'ALL CHECKS PASSED' if not failures else 'FAILED: ' + ', '.join(failures)}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
