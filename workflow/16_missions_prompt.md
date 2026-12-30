Step 16 — Add campaign missions, persistent progression, and smarter enemy AI to BREACHCAM.
Read the current code and workflow/13_maps_summary.md first. The user wants the game to feel like a real shipped FPS.

1. Campaign: Level 1 on safehouse, Level 2 on warehouse, Level 3 on compound. Give each a cinematic operation name and a mission briefing screen with objectives, difficulty, enemy count, time limit and rewards, then a Deploy button.
2. Each mission has sequential server-authoritative objectives: clear hostiles, rescue the hostage (interact with E or mobile button), escort the hostage to extraction. Add a countdown timer. Mission fails on death or timeout, with retry.
3. Increase enemy count and difficulty across levels. Keep Level 1 fair and winnable for a new player; provide health pickups reachable around each map.
4. Mission complete/failed screens show kills, accuracy, time, rank (S/A/B/C), XP earned, and buttons for Next Mission, Retry and Main Menu. Completing a mission unlocks the next one.
5. Persist mission progress, best ranks, best times, XP and player level in SQLite using backward-compatible migrations. Preserve existing tables and records. Add REST endpoints for reading progress. Only the server awards progress, once per match. Default campaign entry should use a unique room so solo players don't collide.
6. Improve enemy AI: patrol between waypoints on all floors, investigate gunshots and nearby footsteps, react to visible players, take cover when hurt or reloading, peek and shoot back, and reposition. Use navigation and real collision. Keep legacy compound_v1 behavior compatible.
7. Add an automated test covering mission completion, failure, unlocking and persistence using a temporary database.

Subsequent steps will add bot-filled multiplayer modes and a full visual and audio redesign. Keep all existing multiplayer, session and database features visible and working.

Work only inside /workspace/breachcam_missions. Another parallel step is upgrading the map visuals in /workspace/bodycam_fps; do not modify that directory.
Keep edits local to new modules where possible and avoid changing map geometry, rendering and map definitions, so this work can be merged cleanly.
Use audio API described in workflow/14_audio_summary.md for mission start, objectives, radio chatter and result stingers.
For browser tests use port 3470 or another unused port, never 3090.
Write the summary to workflow/16_missions_summary.md.

Constraints:
- Do not print or write any API keys, tokens, or environment values. Do not spend Tripo credits in this step.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or the live database data/breachcam.db. For browser tests use a separate port and a temporary database.
- Do not attach to or close existing browser sessions. Do not commit, push, or start long-running servers that you leave behind.
- Preserve multiplayer synchronization, server sessions, SQLite records, desktop controls and mobile controls.
- Run npm run typecheck, npm run build and npm run test:slice, and include any new tests in the test scripts.
- Write a short summary to the corresponding workflow/<step>_<name>_summary.md file.
- Work efficiently: read only the files you need and start implementing within the first several turns. Capture only a handful of browser screenshots at modest resolution; software rendering is slow.
- The live public server on port 3090 serves a separate deployment. Do not modify /workspace/breachcam_live.
