Step 13 — Turn BREACHCAM into a real shipped FPS with three distinct maps.

A player said: "The game don't have level, it does not look like a real game. No maps." Keep the original bodycam FPS gameplay and the existing full-stack multiplayer (real-time synchronization, server-managed rooms, SQLite stats and match records).

Implement now:
1. Multi-map architecture. Keep the original \`compound_v1\` map for compatibility with existing tests and add a registry of three new, richly hand-designed maps. Server rooms must accept a selected map; every client loads the same map at match start. Render each map by rebuilding/switching the level cleanly.
2. Three distinct maps, each with multiple routes and loops (not one corridor), separate spawn points, readable cover, long and short sightlines, unique lighting and props:
   - **Safehouse**: a two-floor apartment building with a living room, kitchen, hallway, bathroom, bedrooms, office, and at least one traversable staircase to a real second floor. Warm interior lights and cool moonlight through windows.
   - **Warehouse**: a large open industrial hall with container lanes, storage racks, loading bays, glass-fronted side offices, and a traversable elevated catwalk reached by stairs. Cool industrial lighting.
   - **Compound**: an outdoor night yard with perimeter walls, two or more enterable buildings, parked vehicles, a watchtower, sandbags, street lamps and searchlights, moonlight and a night sky.
3. **Real vertical gameplay**: players, enemies/bots, camera, remote players, shooting origins, server movement validation and respawns must support different floor heights. Implement walkable floors, stairs and upper-floor collision/support surfaces. Shooting and line-of-sight must be blocked by floors and upper walls. Do not leave players stuck at y=0 or allow walking through upper-floor walls.
4. Make the environments look dense and polished. Reuse existing CC0 textures/models and Tripo GLBs in public/assets, plus detailed procedural geometry for architecture and vehicles. Clean up old level resources when switching maps and keep rendering performant on mobile.
5. Add a temporary way to choose maps in the lobby and support debug URL automation with \`?map=<id>\` (for example \`?debug=1&callsign=TEST&room=MAP01&map=safehouse&autodeploy=1&nolock=1\`). Use stable map IDs \`safehouse\`, \`warehouse\`, and \`compound\`.

Subsequent recorded steps will add missions, team modes, UI and audio, so first make these maps fully playable.

Constraints:
- Do not print or write any API keys, tokens, or environment values. Do not spend Tripo credits in this step.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or the live database data/breachcam.db. For browser tests use a separate port and a temporary database.
- Do not commit, push, or start long-running servers that you leave behind.
- Run \`npm run typecheck\` and \`npm run build\`. Keep \`npm run test:slice\` passing on the original compound_v1 map. Add a small automated check that every new map's spawns, hostage and extraction points are reachable.
- Write a short summary to workflow/13_maps_summary.md.
