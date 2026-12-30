Step 15 — Upgrade the Compound environment and integrate hero props into all three maps.
Read the current code and workflow/13_maps_summary.md. Start implementing quickly.

Review feedback: Warehouse looks good, Safehouse is OK, but Compound looks too blocky and low-poly: boxy pickup truck and armored vehicle, plain flat walls, empty road, and a very dark sky and ground.

Assets already prepared (do NOT spend any more Tripo credits):
- /workspace/breachcam_expansion/tripo/optimized/*.glb: military_pickup, armored_suv, water_tower, industrial_lathe, apartment_kitchen, bedroom_set. Spend ledger: /workspace/breachcam_expansion/tripo/ledger.json (pilot military_pickup first, then five more; 385 -> 205 credits, 180 spent).
- /workspace/breachcam_expansion/prepared/compound/: Poly Haven CC0 textures and models, with credits.json.

Requirements:
1. Copy and integrate these assets. Replace EVERY boxy procedural vehicle in Compound with the real military pickup or armored SUV models, correctly scaled, rotated along each vehicle's length, and resting on the ground with matching collision. Add the water tower as a skyline landmark.
2. Apply real PBR textures: weathered brick and precast concrete for Compound walls and buildings, corrugated metal for sheds, worn asphalt for the road, gravel elsewhere. Break up long walls with pillars, caps, pipes, posters/signs and mounted lights. Add barbed/razor wire along the perimeter walls.
3. Fill the empty yard and road with composed clusters of cover and clutter: sandbag checkpoints, concrete barriers, barrels, tires, crates, pallets, trash bags, utility boxes, weeds/shrubs, a detailed perimeter gate. Keep main routes, spawns and navigation clear.
4. Add ground decals: faded road markings, tire tracks, cracks, oil stains, puddles, manhole covers, dirt patches. Add curbs.
5. Improve lighting so Compound remains a night scene but is readable and cinematic: stronger cool moon fill, warm sodium lamps, practical lights over doors, a floodlight checkpoint, subtle clouds or a better sky, and silhouettes of trees/buildings outside the perimeter.
6. Place the other new hero props: industrial_lathe in Warehouse, apartment_kitchen and bedroom_set in Safehouse.
7. Use instancing/cloning and load only needed assets where practical so mobile remains playable.
8. Update CREDITS.md and save the Tripo ledger as workflow/tripo_spend_maps.json.
9. Rerun the map reachability checks. Capture and inspect new screenshots of Compound from several angles, including the road, and fix anything still looking blocky or empty.

Write the summary to workflow/15_environment_summary.md.

Constraints:
- Do not print or write any API keys, tokens, or environment values. Do not spend Tripo credits in this step.
- Do not touch the live server on port 3090, the Cloudflare tunnel, or the live database data/breachcam.db. For browser tests use a separate port and a temporary database.
- Do not attach to or close existing browser sessions. Do not commit, push, or start long-running servers that you leave behind.
- Preserve multiplayer synchronization, server sessions, SQLite records, desktop controls and mobile controls.
- Run npm run typecheck, npm run build and npm run test:slice, and include any new tests in the test scripts.
- Write a short summary to the corresponding workflow/<step>_<name>_summary.md file.
- Work efficiently: read only the files you need and start implementing within the first several turns. Capture only a handful of browser screenshots at modest resolution; software rendering is slow.
- The live public server on port 3090 serves a separate deployment. Do not modify /workspace/breachcam_live.
- Limit your own visual checks to at most 4 screenshots total. Do not rerun the full 38-screenshot capture.
- Audio was integrated in step 14. Preserve it and use gravel footstep surfaces for the Compound ground.
