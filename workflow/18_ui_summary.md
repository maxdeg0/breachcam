# Step 18 — Menus and HUD redesign

Nothing is committed. The live server on port 3090, the tunnel and `data/breachcam.db` were not touched.

## What changed

**Main menu** (`src/ui/menu.ts`, `src/game/game.ts`, `shared/menuShots.ts`)
- Full-screen over the live game scene: a slow camera dolly past a lit 3D operator (the real in-game model) with a warm key light and a cool rim light. The first-person rifle and the HUD are hidden.
- The backdrop renders at 30 fps and 0.75× resolution, and map switches fade through black.
- Large vertical navigation: MULTIPLAYER (with the live players-online count), PLAY MISSIONS, LEADERBOARD, SETTINGS, CREDITS.
- Operator card: editable callsign, emblem, level, XP bar and career stats.
- Backdrop map selector, and a separate Leaderboard / Recent Matches screen.

**Screens redesigned** — multiplayer browser and room lobby with invite, map selection, campaign list and briefing, debrief, round-end scoreboard, settings, pause, loading screen, credits.
- The loading screen shows the map still, map name, operation details, a field note and a progress bar; it stays up through the 3 s countdown and leaves when the match goes live.
- Map cards and the loading screen use the existing real screenshots, copied to `public/assets/maps/`.

**HUD** (`src/ui/hud.ts`, `src/styles.css`) — top-centre compass with heading and hostage / extraction markers, bottom-right ammo with round pips, bottom-left health, objective tracker, mission timer and team score bar, SVG crosshair, distinct hit and kill markers, kill feed, damage vignette and direction arc, respawn countdown.

**Type and art direction** — Bebas Neue, Barlow Condensed, Barlow and IBM Plex Mono are self-hosted in `public/assets/fonts/` (SIL OFL 1.1) and credited in `CREDITS.md` and the in-game credits. Amber accent, thin rules, monospaced labels, inline SVG icons (`src/ui/icons.ts`).

**Settings** (`src/ui/settings.ts`, replaces `audioSettings.ts`) — sensitivity, master / music / SFX volume, mute and graphics quality (resolution scale + shadow detail), persisted in `localStorage` under `breachcam.settings.v1`. The audio engine gained a master volume.

**Sound** — hover and click sounds now also play on the main menu (they previously covered every screen except it). The menu music already started on the first gesture.

**Mobile** — portrait and landscape layouts with safe-area insets; on touch devices health and ammo sit above the stick and the buttons.

**Preserved** — every element id the game and the browser scripts use (`m-*`, `l-*`, `snd-*`, `c-*`, `h-*`, `r-*`, `mr-*`, `set-*`).

## One server fix

`server/net/lobbyManager.ts`: a host who pressed REMATCH in the same tick the round ended was refused (`ROOM_LOCKED`), because the room had not been flipped to "ended" yet. It now settles the room first, like "return to lobby" already did. `test:multiplayer` failed two of four runs before the fix (the untouched HEAD passed twice, so it is a timing race, not a regression from this step) and passed all three runs after.

## Verification

- `npm run typecheck`, `npm run build`, `npm run test:slice`, `npm run test:missions`, `npm run test:multiplayer`: all pass.
- `test:slice` now checks the six font files, their four OFL texts, the credits, one screenshot per map, and that each map's menu camera shot is in free space with a clear view of the operator (replacing the old "no font files are bundled" check).
- `python3 scripts/verify-ui.py` (built server on a spare port, temp DB, headless Chrome): all checks pass. It drives menu → multiplayer → campaign → records → settings → loading → match → pause → mobile, and checks that layout blocks never overlap, clip or leave the screen.
- Screenshots inspected (`shots/18_ui/`): `01_main_menu`, `02_multiplayer`, `03_hud`, `04_mobile_menu`, `05_mobile_hud`. Several layout bugs were found and fixed this way: menu content overflowing 720p, the footer overlapping the operator card in portrait, the operator hidden behind the card, hit markers never visible, the pause menu taller than the screen, and a RESUME button that did nothing.

## Not checked

- Only five screenshots were taken (one more than asked). Campaign briefing, debrief, round-end scoreboard, records, settings, loading and pause were checked for geometry only — nobody has looked at them.
- The menu backdrop was only looked at on Safehouse. The other three maps are validated against colliders, not seen.
- Nobody listened to the audio; UI sounds and menu music are only confirmed to be wired.
- WebKit / Safari was not tried.

## Note

The live server on port 3090 serves its client from `dist/client` in this directory, so `npm run build` replaced the page it serves. The running server process and its database are unchanged.
