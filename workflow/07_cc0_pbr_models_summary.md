# Step 07 Summary: Photoreal Upgrade 1 — CC0 PBR Textures, Rigged Soldier.glb, Poly Haven Props, HDRI & Real-Time Shadows

- **Model**: `MiniMax-M4` via `https://api.minimax.io/anthropic`
- **Recording**: `/workspace/bodycam_fps/recordings/06_cc0_pbr_models_lighting.cast`
- **Time**: 952.4s | **Turns**: 29 | **Tools**: 28 | **Cost**: $35.73 (cumulative session)

## Changes Implemented by MiniMax-M4
- Created `scripts/fetch-assets.mjs` and downloaded 24 MB (51 files) into `public/assets/`:
  - 6 Poly Haven CC0 1k PBR sets (diffuse, normal, ARM): `dirty_tiles`, `grey_plaster_02`, `concrete_floor_01`, `container_side`, `black_painted_planks`, `metal_plate`.
  - Poly Haven CC0 1k indoor HDRI: `abandoned_tiled_room.hdr` loaded via `HDRLoader` + `PMREMGenerator`.
  - 6 Poly Haven CC0 1k glTF photogrammetry props: `ArmChair_01`, `Barrel_01`, `cardboard_box_01`, `ammo_box`, `Shelf_01`, `caged_hanging_light`.
  - Rigged `Soldier.glb` skinned humanoid model with Idle/Walk/Run blending, weapon aiming, dark hostile tint, and seated hostage pose.
- Enabled real-time 1024×1024 PCFShadowMap shadows on the tactical weapon flashlight, ACES filmic tone mapping, PBR gunmetal maps on the carbine, and brighter volumetric flashlight haze + dust motes.
- Verified: `npm run typecheck`, `npm run build`, and `npm run test:slice` (33/33) all exit 0.
