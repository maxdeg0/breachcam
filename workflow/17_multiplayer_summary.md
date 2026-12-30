# Step 17 — Prominent Multiplayer, Invites, Quick Match, Bots, TDM & Co-op

- Added prominent **MULTIPLAYER** entry alongside **PLAY MISSIONS** on the main menu, with live players-online count, open rooms browser, mode selector (**Team Deathmatch** and **Co-op Hostage Rescue**), and map selector with real map thumbnails (`public/assets/thumbs/`).
- Implemented **Quick Match** (groups players into existing compatible open rooms, creating one only if needed) and one-tap **INVITE** (`?room=CODE` auto-join, including join-in-progress and reconnect handling, with clipboard fallback).
- Added server-authoritative AI operator bots (`server/sim/botAI.ts`) labeled `[BOT] ...` so solo players can launch TDM or Co-op immediately; real humans automatically replace a bot on join and bots backfill if a human leaves; host transfers on departure.
- Added overhead callsigns distinguishing teammates vs. enemies, live Tab/mobile scoreboard, kill feed, respawn countdown, round-end scoreboard with Rematch, and SQLite match/stats persistence excluding bots from the human leaderboard.
- Verified end-to-end with `npm run typecheck`, `npm run build`, `npm run test:multiplayer`, `npm run test:missions`, `npm run test:slice`, and multi-browser invite-link verification (`scripts/verify-multiplayer.py`).
