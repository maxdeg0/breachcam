Step 18 — Completely redesign BREACHCAM menus and HUD to AAA tactical-shooter quality.
The user said: "The UI is just too bad, no sound or music." This is a top priority. Think Ready or Not, Rainbow Six Siege and Call of Duty menus. Read current code and latest workflow summaries first.

Requirements:
1. Main menu: full-screen, animated 3D background using the actual game scene, with a slow cinematic camera move. Place a nicely lit 3D tactical operator character in the scene if feasible. Hide the first-person rifle and HUD in the menu. Keep the background performant and switch maps cleanly when selecting a map or start playing.
2. Bold custom typography using prepared fonts in /workspace/breachcam_expansion/prepared/fonts (Bebas Neue, Barlow Condensed, Barlow, IBM Plex Mono, SIL OFL). Copy them into public/assets/fonts and self-host them; credit them in CREDITS.md.
3. Art direction: dark cinematic gradients, sharp oversized uppercase condensed type, warm amber accent, subtle thin rules, small monospaced tactical labels, SVG icons. Main navigation is a large vertical text list with generous spacing. Avoid generic boxy bordered dev panels, default browser controls and clutter.
4. The main menu must make MULTIPLAYER as prominent as PLAY MISSIONS, plus Leaderboard, Settings and a useful operator card showing callsign (editable), portrait/emblem, level, XP bar and career stats. Show live online count.
5. Redesign every screen consistently: campaign and mission briefing, multiplayer browser, room lobby and invite, map selection, leaderboard and recent matches, settings, loading screen, pause menu, mission results and round-end scoreboard.
6. Map select cards must use real screenshots captured from the actual rendered maps. Save optimized images under public/assets/maps. If pre-captured screenshots exist in /workspace/breachcam_expansion/screenshots, you may use those.
7. Polished loading screen with the map image, large map name, operation details, a tip and a progress indicator.
8. Bodycam HUD: clean and minimal. Top-center compass with headings and objective markers, bottom-right ammo, bottom-left health, objective tracker, timer, SVG crosshair and hit markers (distinct kill marker), kill feed, damage vignette and directional damage indicator, respawn countdown. Keep it readable without covering the center of the view.
9. Smooth transitions and hover/focus states. Respect reduced motion.
10. Mobile-friendly portrait and landscape layouts. Touch controls must not overlap HUD elements. Use safe-area insets.
11. Settings persist in localStorage: sensitivity, master/music/SFX volume, mute, graphics quality. Display controls.
12. Preserve the visibility of full-stack features: multiplayer is the Node.js session server, leaderboard and recent matches come from SQLite. Integrate these as subtle polished labels rather than raw debug panels.
13. Preserve existing element IDs where practical so existing behavior keeps working, but prioritize the redesign.

Take browser screenshots on a separate port with a temporary database, inspect them, and fix overlapping or ugly layouts. Chrome is at /opt/google/chrome/chrome and Playwright is available in Python.

Additional notes:
- Steps 13 (3 maps), 14 (audio), 15 (Compound environment upgrade), 16 (campaign missions & progression), and 17 (multiplayer browser, Quick Match, invites, bots, TDM & Co-op) are all merged on main. Read workflow/14_audio_summary.md, workflow/16_missions_summary.md, and workflow/17_multiplayer_summary.md first.
- Real map screenshots already exist in `public/assets/thumbs/` (`safehouse.jpg`, `warehouse.jpg`, `compound.jpg`, `compound_v1.jpg`); reuse them for map select cards and loading screens (or copy/link under `public/assets/maps/` if needed) so you don't waste time re-capturing map screenshots.
- Keep all existing functionality working: campaign missions & briefing/debrief, multiplayer Quick Match / invite links (`?room=CODE`) / room browser / TDM & Co-op / bots / scoreboard, Safari/WebKit auto-connect, audio volume sliders + mute + first-gesture unlock, desktop + mobile controls, and full-stack SQLite leaderboard/recent matches visibility.
- Note: `scripts/smoke-slice.ts` checks `no font files are bundled` — update that test check in `scripts/smoke-slice.ts` to verify the self-hosted OFL fonts in `public/assets/fonts/` and their credits in `CREDITS.md` instead of failing on bundled fonts!
- Run `npm run typecheck`, `npm run build`, `npm run test:slice`, `npm run test:multiplayer`, and `npm run test:missions`.
- Capture at most 4 quick screenshots (e.g. main menu, multiplayer/map select, HUD, mobile layout) at modest resolution on a spare port with a temp DB to verify zero overlaps.
- Write the summary to `workflow/18_ui_summary.md`.

Constraints:
- Do not print or write any API keys, tokens, or environment values. Do not spend Tripo credits in this step.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or the live database data/breachcam.db. For browser tests use a separate port and a temporary database.
- Do not attach to or close existing browser sessions. Do not commit, push, or start long-running servers that you leave behind.
- Preserve multiplayer synchronization, server sessions, SQLite records, desktop controls and mobile controls.
- Run npm run typecheck, npm run build and npm run test:slice, and include any new tests in the test scripts.
- Write a short summary to the corresponding workflow/<step>_<name>_summary.md file.
- Work efficiently: read only the files you need and start implementing within the first several turns. Capture only a handful of browser screenshots at modest resolution; software rendering is slow.
- The live public server on port 3090 serves a separate deployment. Do not modify /workspace/breachcam_live.
