# Step 16 — Campaign missions, persistent progression, smarter enemy AI

Worktree: `/workspace/breachcam_missions`. Nothing committed, nothing outside the worktree changed, no server left running.

## What exists

**Server (authoritative)**
- `shared/missions.ts` — the three missions (Level 1 Safehouse, Level 2 Warehouse, Level 3 Compound) with operation names, briefings, objectives, tuning, pickups, time limits, rewards, plus the pure rank / XP / level rules.
- `server/sim/missionDirector.ts` — hostile posts and patrol routes, sequential objectives (clear → rescue → escort), countdown, health pickups, hostage escort and extraction.
- `server/sim/enemyAI.ts` — patrol, hearing, sight, cover / peek / reposition on top of the legacy state machine; legacy matches use `DEFAULT_TUNING`.
- `server/db/schema.ts` (migration 2: `player_progress`, `mission_progress`, `mission_awards`), `server/db/progressRepo.ts` (one award per match and operator).
- `server/rest/routes.ts` — `GET /api/campaign`, `GET /api/players/:name/progress`, progress embedded in `GET /api/players/:name`.
- `server/net/lobbyManager.ts` / `wsServer.ts` — `campaign_start` opens a unique room and goes straight into the countdown; locked and unknown missions are refused.

**Client (this session)**
- `src/ui/campaign.ts` — mission select and briefing (op name, briefing, objectives, difficulty, hostiles, time limit, rewards, lock state, best rank / time, DEPLOY) and the debrief (kills, accuracy, time, rank, XP, level, Next Mission / Retry / Main Menu).
- `src/ui/hud.ts` — campaign tracker: the three objectives with their state, countdown, hostiles left, medkits, distance to the hostage / extraction, medkit flash.
- `src/render/pickups.ts` — glowing blue medkits and the green extraction beacons of the escort.
- `src/game/game.ts`, `src/main.ts`, `src/ui/api.ts`, `src/ui/lobby.ts` (CAMPAIGN button), `src/ui/uiSounds.ts`, `index.html`, `src/styles.css`.
- Audio: `missionStart` at match start, `objective('clear' | 'secured' | 'extract')` on stage changes, `radio` for time warnings, contact, hostage nearby and the result, `stinger` at the end.

## The four failing checks in `npm run test:missions`

| Check | Cause | Fix |
|---|---|---|
| rank falls as the clock runs | the time term was clamped at 0 and saturated, so a slow run never dropped below B | `missionScore` reweighted: 42% time, 30% accuracy, 28% damage; the time score is 1 up to 0.8× par, 0 at 1.4× par and −1 at 2× par |
| sprinting footsteps | `handleState` measured speed after overwriting the position, so it was always 0 and hostiles never heard steps | speed is measured from the previous position. The test now picks any hostile with a hidden 6 m approach (it used to depend on where a hostile happened to be after two minutes of patrol) and sends each next position instead of teleporting first |
| hurt hostile runs for cover | a hostile stopping up to 0.35 m short of its cover spot could still be visible | cover spots must stay hidden 0.3 m around them and be walkable from their waypoint; a hostile settles within 0.2 m |
| progress is persisted | the stored best time was in milliseconds, the debrief clock in whole seconds | a mission is timed, ranked and stored in whole seconds |

## Verification

- `npm run typecheck`, `npm run build`, `npm run test:missions` and `npm run test:slice` all pass. `test:missions` also passed three consecutive runs after the fixes.
- Two one-off headless Chrome passes (ports 3493 / 3494, temporary database, no screenshots): lobby → CAMPAIGN → briefing → locked mission refuses → DEPLOY → match with the tracker, timer, hostiles, medkits and four pickup meshes; then the success and failure debriefs, Retry, Next Mission, Back and Main Menu. No page errors.

## Not checked

- No screenshots were taken: how the medkits and beacons look in the render is unverified.
- No audio was listened to.
- No full mission was played in the browser; completion, failure, unlocking and persistence are covered by `test:missions` driving real WebSocket clients.
- Touch layout was not tried on a device, and WebKit was not tried.

## Merging with the environment upgrade

`src/render/level.ts`, `build.ts`, `dress.ts`, `env.ts`, `textures.ts` and `shared/maps/*` were not touched. `src/render/pickups.ts` is new and only imports `radialTexture` from `textures.ts`.
