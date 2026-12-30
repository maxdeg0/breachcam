Step 10 looks dramatically better — the neutral green-gray color grade, closed EOTech optic, smooth gloved sleeve, zero motion-blur smear, and clean HUD are right on target.

We now have a funded **Tripo 3D API** key available in the shell environment as `TRIPO_API_KEY` (1,000 credits starting balance).
**CRITICAL SECURITY RULE**: NEVER print, echo, log, or write `TRIPO_API_KEY` (or any part of it) to stdout, stderr, files, or recordings. Only read `process.env.TRIPO_API_KEY` inside the script for the `Authorization: Bearer ...` header.

**SPEND-CAREFULLY RULE**: We must NOT blow credits blindly. In this step, generate **ONLY TWO PILOT ASSETS** first so we can render them in the game lighting and judge their realism side by side with `/workspace/minimax_m4_pitch/ref_15.jpg` and `ref_70.jpg` before deciding whether to generate the rest of the warehouse props.

Please do the following:

1. **Write `scripts/generate-tripo-assets.mjs`**:
   - Uses Tripo OpenAPI v2: `https://api.tripo3d.ai/v2/openapi`.
   - Checks `GET /user/balance` BEFORE and AFTER each asset generation, recording exact credits spent per asset into `workflow/tripo_spend.json` (along with task IDs, model version, file paths, and file sizes).
   - Supports `--pilot` (generates ONLY the 2 pilot assets below; idempotent — skips if GLB already exists unless `--force`) and a `--batch` mode we can populate later after reviewing the pilot.
   - Uses `POST /task` with:
     - `type: "text_to_model"`
     - `model_version: "v3.0-20250812"` (if the API rejects that version string, fall back once to `"v2.5-20250123"`)
     - `texture: true`, `pbr: true`, `texture_quality: "detailed"`
     - `face_limit`: `16000` for the soldier, `10000` for the shipping container (sane real-time game triangle counts)
   - Polls `GET /task/{task_id}` every 4 seconds until `status === "success"` (or failed), then downloads `output.pbr_model || output.model` to `public/assets/models/tripo/`.
   - Never regenerate the same asset more than once on error; fail cleanly and log the error.

2. **Generate ONLY the 2 pilot assets now (`node scripts/generate-tripo-assets.mjs --pilot`)**:
   - **Pilot 1 — Tactical Enemy Soldier** (`public/assets/models/tripo/enemy_tactical.glb`):
     - Prompt: `"Photorealistic tactical armed militant soldier standing in neutral A-pose, wearing dark olive-gray combat jacket, black balaclava mask, plate carrier tactical vest with pouches, dark cargo pants, combat boots, gritty weathered fabric and gear, realistic game character asset, clean topology, no base or pedestal"`
     - After `text_to_model` succeeds, check `GET /user/balance`, and try `animate_prerigcheck` -> if `riggable: true`, run `animate_rig` (`original_model_task_id`, `out_format: "glb"`, `rig_type: "biped"`) so we get a rigged biped GLB; if not riggable or if rigging fails, keep the textured PBR GLB cleanly.
   - **Pilot 2 — Weathered Corrugated Shipping Container** (`public/assets/models/tripo/shipping_container.glb`):
     - Prompt: `"Photorealistic weathered rust-brown industrial 20ft corrugated steel shipping container, scratched worn paint, subtle white stenciled ID numbers on the side, heavy steel corner castings and doors, realistic gritty warehouse prop, PBR metal roughness, no ground plane"`

3. **Integrate both pilot GLBs into the game**:
   - Inspect their bounding boxes, orientation, triangle counts, and bone names (if rigged) with a small node inspection script first.
   - In `src/render/humanoid.ts`: load `/assets/models/tripo/enemy_tactical.glb` for hostile enemies (keeping `Soldier.glb` for friendly operators and the seated hostage, and as fallback while loading). If `enemy_tactical.glb` is rigged, drive subtle idle/walk/aim pose on its skeleton; if static, orient it facing forward with subtle walk bob/sway and weapon attachment so it looks natural in-game. Scale accurately to ~1.78m tall and ground its feet at `y = 0`.
   - In `src/render/level.ts`: load `/assets/models/tripo/shipping_container.glb` and place it cleanly in the warehouse as the hero shipping container(s) (replacing the simple box container meshes while keeping collision unchanged in `shared/map.ts`).
   - Update `CREDITS.md` to credit **Tripo 3D** (`https://www.tripo3d.ai`) for AI-generated PBR 3D character and prop assets.

4. **Verify**:
   - Run `npm run typecheck`, `npm run build`, and `npm run test:slice` (all must pass with exit 0).
   - Print the starting balance, ending balance, and exact credits spent per pilot asset from `workflow/tripo_spend.json`.
