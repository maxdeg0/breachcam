You are building **BREACHCAM**, a realistic tactical bodycam FPS browser game with a full-stack multiplayer backend, inside `/workspace/bodycam_fps`.

### Game & Visual Direction
- **Aesthetic**: Dark, gritty, hyper-atmospheric hostage-rescue bodycam FPS in the browser (Three.js + Vite + TypeScript).
- **Environment**: Interior hostage-rescue compound (gritty tiled corridor, concrete apartment rooms, wooden doors/doorframes, supply room with crates & shelves, overhead dim flickering fixtures, grime/peeling plaster procedural textures).
- **Lighting**: Pitch-dark/low-ambient interiors lit primarily by the operator's weapon-mounted tactical flashlight (SpotLight with shadows) + dim practical lights.
- **Weapon & Controls**: WASD + PointerLock mouse-look + Sprint/Crouch + Left-click fire + Right-click ADS (aim down red-dot) + R reload + F flashlight toggle + E rescue hostage. Procedural detailed first-person tactical rifle with glowing red-dot optic, recoil kick, muzzle flash light, and reload animation.
- **Bodycam Post-Processing**: Custom full-screen shader (subtle fisheye/barrel distortion, dark vignette, film grain, slight chromatic aberration), procedural walking/breathing head-bob, and a minimal bodycam HUD overlay (top-right `REC ●` live timestamp + `AXON-SIM // CAM 04`, bottom-right minimal ammo counter like `30 / 90`, subtle health & objective indicator).
- **Gameplay**: Hostile armed AI enemies in rooms + a hostage to locate and secure (press E near hostage to rescue).

### Full-Stack Multiplayer & Backend
- **Single unified project** in `/workspace/bodycam_fps` (one `package.json` and one `node_modules` to stay lean).
- **Backend Server**: Node.js + Express + WebSocket (`ws`) authoritative server handling:
  - Lobby & match sessions (create/join lobby by room code or quick-join, player roster, match lifecycle).
  - Real-time multiplayer synchronization across 2+ browser clients (player positions, yaw/pitch, weapon fire events, muzzle flash, enemy & hostage states, kills/deaths, remote operator 3D avatars with flashlights).
- **Database**: SQLite (prefer Node 24's built-in `node:sqlite` or `better-sqlite3`, stored at `/workspace/bodycam_fps/data/breachcam.db`) storing:
  - `players` (id, username, kills, deaths, shots_fired, shots_hit, matches_played, wins, hostages_rescued, updated_at)
  - `matches` (id, room_code, map_name, status, started_at, ended_at, winner_name)
  - `match_players` (match_id, player_id, kills, deaths, accuracy, rescued_hostage)
- **REST API**: `GET /api/health`, `GET /api/lobbies`, `GET /api/leaderboard`, `GET /api/matches`, `GET /api/players/:username`.
- **In-Game UI**: Sleek dark tactical Lobby / Join screen (enter callsign, create/join room, view live Leaderboard from DB, click DEPLOY) and post-match stats overlay.

### Task for THIS step (Step 01–02: Architecture & Plan ONLY)
Do NOT implement the game code yet. Design the complete technical architecture and write it to `/workspace/bodycam_fps/ARCHITECTURE_PLAN.md`. Include:
1. Exact directory structure & single-package `package.json` dependencies/scripts.
2. Three.js rendering, procedural textures, weapon model, and bodycam post-processing shader design.
3. Authoritative WebSocket message protocol (client -> server and server -> client).
4. SQLite database schema and REST API contract.
5. Vertical Slice checklist for Step 03 so we can verify 2 live browser clients syncing + DB writes immediately.

Write `/workspace/bodycam_fps/ARCHITECTURE_PLAN.md` and summarize the plan concisely.