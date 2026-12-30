Proceed to **Step 03: First Playable Vertical Slice**. Implement the full-stack BREACHCAM game according to `ARCHITECTURE_PLAN.md` inside `/workspace/bodycam_fps`.

### Requirements for this build
1. **Unified Project & Dependencies**: Create `package.json`, `tsconfig.json`, `vite.config.ts`, and run `npm install` (single `node_modules` in `/workspace/bodycam_fps`).
2. **Shared Layer (`shared/`)**: Map geometry & collision (`map.ts`, `collision.ts`), protocol types, and constants. Make the interior compound atmospheric and recognizable:
   - Gritty tiled entry bathroom/corridor, apartment hallway & living room with furniture/cover, wooden doors/frames, and a storage/warehouse room with crates & shelves where the hostage is held.
   - Ensure the two spawn positions face down a compelling sightline (and operators can easily see each other in multiplayer).
3. **Backend Server (`server/`)**:
   - Express + `ws` on port `3001` (configurable via `PORT`, also serving built client static files when `dist/` exists, and proxied cleanly from Vite dev server on `5173`).
   - Built-in `node:sqlite` database at `/workspace/bodycam_fps/data/breachcam.db` with `players`, `matches`, `match_players` tables and REST endpoints (`/api/health`, `/api/lobbies`, `/api/leaderboard`, `/api/matches`, `/api/players/:username`).
   - Authoritative 30 Hz simulation / 20 Hz snapshots: lobbies, real-time player position/yaw/pitch/flashlight/fire sync, hostile AI enemies that patrol/alert/fire, hostage rescue (`E` key), hitscan & damage, and DB stats persistence on kills/deaths/match end.
4. **3D Bodycam Client (`src/`)**:
   - Procedural gritty textures (cracked tiles, stained plaster, concrete, wood doors, crate slats, floor boards) so surfaces look realistic under the tactical flashlight.
   - Detailed procedural first-person tactical rifle (receiver, barrel, rail, handguard, magazine, stock, glowing holographic red-dot sight with visible reticle dot, weapon-mounted tactical flashlight) + smooth recoil kick, muzzle flash light, ADS right-click zoom, reload animation, and walking/breathing head-bob.
   - Custom bodycam post-processing shader (subtle fisheye barrel distortion, vignette, film grain, subtle chromatic aberration, gritty color grade) + minimal bodycam HUD (`REC ●` live clock + `AXON-SIM // CAM 04`, bottom-right ammo `30 / 90`, subtle health & objective indicator, subtle player/room status).
   - Remote player 3D tactical operator avatars (body, helmet, rifle, visible flashlight beam & callsign tag) so 2 clients clearly see each other move and shoot.
   - Sleek dark tactical Lobby overlay (callsign input, room code, quick deploy, live Leaderboard fetched from `/api/leaderboard`). Also support optional URL query params `?callsign=NAME&room=CODE&autodeploy=1` so a browser can jump straight into a room for automated testing/demos without breaking manual lobby usage.
5. **Verification**:
   - Implement `npm run test:slice` (testing 2 WebSocket clients syncing, combat/kill/rescue, REST API, and SQLite DB writes).
   - Run TypeScript typecheck, `npm run build`, and `npm run test:slice` to verify everything works cleanly. Fix any issues you find.

Summarize everything built, commands run, and any issues encountered.