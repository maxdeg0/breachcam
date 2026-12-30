The Step 11 Tripo pilot looks AWESOME — both `enemy_tactical.glb` and `shipping_container.glb` look genuinely photorealistic in our neutral green-gray bodycam lighting, and they only cost 85 credits total (915 credits remaining).

Now let's run the full **Tripo 3D asset upgrade + GLB optimization** while staying well under our 900-credit total cap (we have 915 credits left; this batch should spend ~530 credits, leaving ~385 credits untouched).

**CRITICAL SECURITY RULE**: NEVER print, echo, log, or write `TRIPO_API_KEY` anywhere. Only read `process.env.TRIPO_API_KEY` for the `Authorization: Bearer ...` header. Never regenerate the same asset more than once on error.

Please do the following:

1. **Populate `--batch` in `scripts/generate-tripo-assets.mjs`** (with concurrency 4 so all 16 assets finish in ~4–5 minutes, idempotent skip if file exists, tracking balance before/after and per-asset credit cost in `workflow/tripo_spend.json`):
   - **2 Rigged Characters** (`v3.0-20250812`, `pbr: true`, `texture_quality: "detailed"`, `face_limit: 16000`, plus `animate_prerigcheck` -> `animate_rig` `biped`):
     1. `operator_swat.glb` — `"Photorealistic tactical SWAT police operator standing in neutral A-pose, wearing matte black ballistic helmet with visor rail, black tactical plate carrier vest with magazine pouches, dark navy combat uniform, tactical gloves, knee pads, combat boots, gritty weathered fabric, realistic game character asset, no base"`
     2. `hostage_civilian.glb` — `"Photorealistic civilian male hostage standing in neutral A-pose, wearing worn faded brown utility jacket, wrinkled gray t-shirt, dark blue jeans, scuffed sneakers, realistic weathered clothing, grounded game character asset, no base or pedestal"`
   - **14 Realistic Warehouse & Interior Props** (`v3.0-20250812`, `pbr: true`, `texture_quality: "detailed"`, `face_limit: 8000` for small/medium props, `12000` for forklift/shelf):
     3. `wooden_pallet.glb` — `"Photorealistic weathered stack of three wooden industrial shipping pallets, splintered stained pine planks, rusty nails, gritty warehouse prop, no ground plane"`
     4. `cardboard_box_stack.glb` — `"Photorealistic messy stack of five battered brown corrugated cardboard shipping boxes sealed with packing tape, dented corners, warehouse storage prop, no ground plane"`
     5. `metal_warehouse_shelf.glb` — `"Photorealistic tall weathered industrial steel warehouse shelving rack stocked with cardboard boxes, cans, and storage bottles on four shelves, scratched gray painted metal, gritty realistic prop, no ground plane"`
     6. `oil_drum_barrel.glb` — `"Photorealistic dented weathered industrial 55-gallon steel oil drum barrel, chipped dark blue and rusted metal paint, gritty warehouse prop, no ground plane"`
     7. `wooden_ammo_crate.glb` — `"Photorealistic heavy weathered olive-drab wooden military supply crate with rusted metal corner brackets and latches, gritty realistic warehouse prop, no ground plane"`
     8. `forklift.glb` — `"Photorealistic weathered scratched yellow industrial warehouse counterbalance forklift truck, black rubber tires, steel mast and forks, worn driver seat, gritty realistic game prop, no ground plane"`
     9. `pallet_jack.glb` — `"Photorealistic worn rusted orange industrial hydraulic steel pallet jack hand truck, scuffed paint, gritty warehouse prop, no ground plane"`
     10. `concrete_barrier.glb` — `"Photorealistic chipped weathered gray concrete jersey barrier block with rebar scuff marks and dirt stains, gritty industrial prop, no ground plane"`
     11. `plastic_tote_crates.glb` — `"Photorealistic stack of three heavy-duty dark gray industrial plastic storage tote bins with hinged lids, dusty scuffed plastic, gritty warehouse prop, no ground plane"`
     12. `generator_unit.glb` — `"Photorealistic weathered industrial diesel generator metal cabinet box with vents, gauges, and rust streaks, gritty warehouse equipment prop, no ground plane"`
     13. `work_table_clutter.glb` — `"Photorealistic worn stained wooden industrial workbench table with rusted metal legs, toolbox, and scattered spray cans on top, gritty warehouse prop, no ground plane"`
     14. `sandbag_wall.glb` — `"Photorealistic low tactical barricade wall made of stacked dirty tan burlap sandbags, weathered gritty combat cover prop, no ground plane"`
     15. `tactical_sofa.glb` — `"Photorealistic worn dark charcoal fabric three-seater living room sofa with wrinkled cushions and scuffed wooden feet, gritty abandoned house furniture prop, no ground plane"`
     16. `office_desk_monitor.glb` — `"Photorealistic worn scratched wooden office desk with an old dusty dark-gray computer monitor, keyboard, and stack of papers on top, gritty realistic interior prop, no ground plane"`

   Run `node scripts/generate-tripo-assets.mjs --batch`.

2. **Optimize ALL Tripo GLBs** (`scripts/optimize-tripo-glbs.mjs` or Python script):
   - Tripo embeds 4K PNG textures (~15–18 MB per GLB). Resize all embedded textures inside `public/assets/models/tripo/*.glb` to max 1024×1024 (JPEG quality 82 for color/albedo maps, PNG/JPEG 1024 for normal/roughness) — or use `@gltf-transform/cli` / `gltf-transform` if installed or a clean Python/Node GLB re-packer — so each GLB shrinks to **~1–2.5 MB** and total `public/assets/models/tripo/` stays under ~35 MB while keeping crisp PBR detail! Verify every optimized GLB still parses cleanly.

3. **Integrate ALL generated assets into the game**:
   - `src/render/humanoid.ts`:
     - Use `operator_swat.glb` for friendly operators (replaces the sci-fi white `Soldier.glb`!).
     - Use `hostage_civilian.glb` for the hostage (seated/kneeling pose, replaces white `Soldier.glb`!).
     - Keep `enemy_tactical.glb` for hostile enemies, and **tighten the enemy rifle grip/alignment** so the rifle points cleanly forward from both hands toward the player (no drooping/sideways barrel).
   - `src/render/level.ts` & `shared/map.ts`:
     - Place **1–2 full-scale hero shipping containers** (`shipping_container.glb` at realistic ~2.3m tall × 4.4m long proportions, matching `ref_70.jpg`!) in the warehouse, plus realistic clusters of `metal_warehouse_shelf.glb`, `cardboard_box_stack.glb`, `wooden_pallet.glb`, `oil_drum_barrel.glb`, `wooden_ammo_crate.glb`, `forklift.glb`, `pallet_jack.glb`, `concrete_barrier.glb`, `plastic_tote_crates.glb`, `generator_unit.glb`, `work_table_clutter.glb`, and `sandbag_wall.glb`.
     - Place `tactical_sofa.glb` and `office_desk_monitor.glb` in the living room / interior rooms so `ref_15`-style interior angles also look super realistic.
     - Keep all spawn points, doorway clearances, hostage reachability, and `test:slice` bot paths completely clear and passing!
   - Update `CREDITS.md` to list all Tripo 3D assets cleanly.

4. **Verify**:
   - Run `npm run typecheck`, `npm run build`, and `npm run test:slice` (all 33/33 must pass with exit 0).
   - Print total Tripo credits spent, per-asset credits, ending balance, and optimized total size of `public/assets/models/tripo/`.
