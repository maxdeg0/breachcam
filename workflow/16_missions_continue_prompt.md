Continue Step 16 — Campaign missions, persistent progression, and smarter enemy AI in /workspace/breachcam_missions.

Your earlier session was interrupted after completing the server-side mission director, enemy AI, SQLite progression tables/repo, REST endpoints, and scripts/test-missions.ts (all of which already pass npm run typecheck).

Finish Step 16 efficiently:
1. Run `npm run test:missions` and fix the 4 remaining test/logic issues (rank curve, sprinting-footstep test spot, hurt-hostile cover check, and persisted progress check) so `npm run test:missions` passes 100%.
2. Complete the client-side campaign integration in `src/` (keep edits clean and avoid touching map geometry/rendering in `src/render/level.ts`, `build.ts`, `dress.ts`, `env.ts`, `textures.ts`, `shared/maps/*` so we can merge cleanly with the environment upgrade):
   - Campaign selection + Mission Briefing screen (Level 1 Safehouse, Level 2 Warehouse, Level 3 Compound, showing op name, objectives, difficulty, enemy count, time limit, rewards, lock state, best rank/time, and Deploy button).
   - HUD updates during a mission: sequential objective tracker (clear -> rescue -> escort), countdown timer, hostiles remaining, extraction progress, health pickup visuals/feedback (you may render simple glowing medkit pickups inside `game.ts` or a small new helper `src/render/pickups.ts`).
   - Mission Complete / Failed screen showing kills, accuracy, time, rank (S/A/B/C), XP earned, level, and buttons for Next Mission, Retry, and Main Menu.
   - Hook audio API (`workflow/14_audio_summary.md`): `missionStart`, `objective`, `radio`, `stinger`.
3. Keep all existing multiplayer/session/DB/desktop/mobile features working.
4. Run `npm run typecheck`, `npm run build`, `npm run test:missions`, and `npm run test:slice` and confirm all pass. Do NOT run slow headless Chrome screenshot loops; keep verification fast.
5. Write a concise summary to `workflow/16_missions_summary.md`.

Constraints:
- Work ONLY inside /workspace/breachcam_missions.
- Do not print or write any API keys, tokens, or environment values.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or /workspace/breachcam_live.
- Do not commit, push, or leave background servers running.
