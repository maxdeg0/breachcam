Step 17 — Make BREACHCAM multiplayer obvious and fun, even for one real person testing it.
Read the current code and the latest workflow summaries first.

The user said "And no multiplayer." Fix this end to end:
1. Add a large, prominent MULTIPLAYER button to the main menu, alongside PLAY MISSIONS. The multiplayer screen shows a live players-online count and a live list of open rooms (map, mode, human count, bots, status), updated in real time.
2. One-tap INVITE copies a room link using the current origin, for example https://host/?room=ABCDE. Opening that link directly joins that room automatically, including after the socket reconnects. If the room is already in a match, let the invited player join the ongoing match when possible. Provide a clipboard fallback and visual confirmation. Show a clear error for missing or full rooms.
3. QUICK MATCH puts players together in an existing compatible open room, creating one only if needed. Rooms support map selection with thumbnails from real screenshots and a mode selector.
4. Implement two bot-filled modes:
   - Team Deathmatch: two teams, Blue and Red. Fill to balanced teams with clearly labeled AI bots such as [BOT] RAVEN. Bots navigate, take cover, aim and shoot at the opposing team. No friendly fire. Players and bots respawn with a visible countdown. End by kill limit or timer with a round-end scoreboard and rematch.
   - Co-op Hostage Rescue: allied AI squad operators fight alongside humans against hostiles, move toward objectives and help clear the map. Humans can rescue the hostage and extract.
5. A match must always start with only one human. When another real player joins, remove a bot from the same team and give that real player its slot, both in the lobby and during a match. If a real player leaves an ongoing match, backfill with a bot. Host departure must transfer hosting to another human.
6. Show callsigns above other players' heads, distinguishing teammates and enemies. Add a live scoreboard (hold Tab on desktop, tap button on mobile) and a kill feed to the HUD.
7. Persist real humans' multiplayer results and match records in SQLite. Don't pollute the human leaderboard with bots.
8. Add automated tests with multiple WebSocket clients: quick match groups two players, bots fill a solo room, a second real player replaces a bot, and both modes work.

Keep Safari/WebKit auto-connect, prefilled random callsigns, connection error messages, relative wss connections, pointer-lock fallback and mobile controls working.

Additional notes:
- Steps 13 (3 maps), 14 (audio), 15 (Compound environment upgrade), and 16 (campaign missions & progression) are already merged on main. Read workflow/14_audio_summary.md and workflow/16_missions_summary.md so you preserve all mission/campaign, audio, and map features cleanly.
- Hook audio API for TDM / Co-op missionStart, victory/defeat stingers, radio chatter, and hit/kill sounds.
- Add an npm script `test:multiplayer` in package.json covering multi-client quick match, invite links, bot backfill, human-replaces-bot, TDM, and Co-op.
- Run `npm run typecheck`, `npm run build`, `npm run test:multiplayer`, `npm run test:missions`, and `npm run test:slice`. Do NOT run slow headless Chrome screenshot loops; keep verification fast.
- Write the summary to `workflow/17_multiplayer_summary.md`.

Constraints:
- Do not print or write any API keys, tokens, or environment values. Do not spend Tripo credits in this step.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or the live database data/breachcam.db. For browser tests use a separate port and a temporary database.
- Do not attach to or close existing browser sessions. Do not commit, push, or start long-running servers that you leave behind.
- Preserve multiplayer synchronization, server sessions, SQLite records, desktop controls and mobile controls.
- Run npm run typecheck, npm run build and npm run test:slice, and include any new tests in the test scripts.
- Write a short summary to the corresponding workflow/<step>_<name>_summary.md file.
- Work efficiently: read only the files you need and start implementing within the first several turns. Capture only a handful of browser screenshots at modest resolution; software rendering is slow.
- The live public server on port 3090 serves a separate deployment. Do not modify /workspace/breachcam_live.
