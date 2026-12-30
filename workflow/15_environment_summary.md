# Step 15 — Compound Environment Upgrade & Hero Props

- Replaced all boxy procedural Compound vehicles with real generated Tripo 3D models (`military_pickup.glb`, `armored_suv.glb`) and added `water_tower.glb` as a skyline landmark.
- Integrated hero props into the other maps: `industrial_lathe.glb` (Warehouse), `apartment_kitchen.glb` and `bedroom_set.glb` (Safehouse).
- Saved Tripo spend ledger to `workflow/tripo_spend_maps.json` (6 models, 180 credits spent, 385 -> 205 remaining).
- Added real Poly Haven CC0 PBR textures (`worn_brick_wall`, `precast_concrete_wall`, `worn_asphalt`, `gravel_ground_01`, `rusty_corrugated_iron`, `old_wood_floor`) and CC0 clutter models (`old_tyre`, `trashbag`, `utility_box_01`, `propane_tank`, `shrub_sorrel_01`, `barrel_03`) with instanced cell batching.
- Upgraded Compound with barbed/razor wire along perimeter walls, wall pillars/pipes/posters/practical lights, sandbag checkpoints, concrete barriers, curbs, ground decals (road markings, cracks, oil stains, puddles, tire tracks, manholes), gravel vs. concrete footstep surfaces, stronger moonlit sky + clouds, and exterior tree/building silhouettes.
- Fixed instanced model vertical grounding and rotated tyre scale calculation after visual inspection of Compound screenshots.
- Updated `CREDITS.md` and verified with `npm run typecheck`, `npm run build`, `npm run test:maps`, and `npm run test:slice`.
