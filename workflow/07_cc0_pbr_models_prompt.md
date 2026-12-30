Looking at the Step 06 screenshots (living-room doorway and warehouse), the mood is getting much better, but procedural boxes and canvas-drawn textures still can't match photoreal bodycam footage:
- The enemies still look like blocky robot mannequins (square torsos, rectangular arms, pill heads).
- The walls, tiles, wood, concrete, and metal still read as procedural 2D drawings instead of real photographed PBR surfaces.
- The furniture and props (armchairs, crates, shelves, barrels, lights) are still bare boxes.
- The scene needs real-time flashlight shadows, a real indoor HDRI for realistic metallic/roughness reflections on the rifle and wet tiles, and stronger volumetric dust/haze in the flashlight beam.

Let's upgrade BREACHCAM with REAL CC0 assets (keep total downloaded asset footprint under ~40 MB so disk stays lean):

1. **Download real CC0 1k PBR texture sets from Poly Haven** into `public/assets/textures/` (query `https://api.polyhaven.com/files/<slug>` and download the 1k `Diffuse` jpg, `nor_gl` jpg/png, and `arm` / `Rough` jpg):
   - `dirty_tiles` (corridor & bathroom glazed tiles)
   - `grey_plaster_02` (aged interior plaster walls & ceilings)
   - `concrete_floor_01` (warehouse & utility concrete floors)
   - `container_side` (corrugated shipping container / warehouse metal)
   - `black_painted_planks` (wood doors, frames, crates, trim)
   - `metal_plate` (tactical rifle gunmetal normal/roughness & industrial metal)
   Wire `src/render/textures.ts` to load these real PBR sets (`map`, `normalMap`, `roughnessMap`/`aoMap`, proper `SRGBColorSpace` on albedo, linear on normal/ARM, clean UV repeat) with instant procedural fallback while loading so the first frame never flashes black.

2. **Download a real CC0 1k indoor HDRI from Poly Haven** into `public/assets/hdri/`:
   - `abandoned_tiled_room` (`hdri.1k.hdr.url` from `https://api.polyhaven.com/files/abandoned_tiled_room`)
   Load it via `RGBELoader` + `PMREMGenerator` in `src/game/game.ts` as `scene.environment` (with subtle `environmentIntensity` ~0.25–0.35 so dark corners stay pitch-dark while gunmetal, wet tiles, and corrugated metal catch photoreal specular reflections!).

3. **Download real CC0 glTF/GLB models** into `public/assets/models/`:
   - **Rigged human characters**: Download `Soldier.glb` from `https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb` (~2.1 MB, CC0). Wire `src/render/humanoid.ts` using `GLTFLoader` + `SkeletonUtils.clone` (from `three/examples/jsm/utils/SkeletonUtils.js`) so operators, hostiles (darkened tactical gear tint), and the hostage render as REAL rigged human models with Idle/Walk/Run animations (keeping the existing procedural mesh as an instant fallback until the GLB loads!).
   - **Photogrammetry interior props (Poly Haven 1k glTF)**: Download the 1k `gltf` (+ its bin & textures from `gltf.1k.gltf.include`) for `ArmChair_01`, `Barrel_01`, `cardboard_box_01`, `ammo_box`, `Shelf_01`, and `caged_hanging_light`. Load them with `GLTFLoader` in `src/render/level.ts` and place scaled clones at the matching room prop/crate/furniture/warehouse locations (keeping `shared/map.ts` collision boxes unchanged!).

4. **Real-time shadows, PBR rifle sheen, and volumetric flashlight haze**:
   - Enable `renderer.shadowMap.enabled = true` (`THREE.PCFSoftShadowMap`) and `THREE.ACESFilmicToneMapping`.
   - Set `castShadow = true` on the player's weapon flashlight `SpotLight` (1024×1024 shadow map, clean `shadow.bias = -0.0005`, `shadow.normalBias = 0.02`) and enable `castShadow`/`receiveShadow` on walls, doors, props, and characters so the flashlight casts dramatic real-time hard/soft bodycam shadows!
   - Apply the real `metal_plate` PBR normal/roughness map to the tactical carbine in `src/render/rifle.ts` so the receiver, rails, and holo sight catch realistic metallic glints from the HDRI and muzzle flash.
   - Make the volumetric flashlight dust/haze cone (`src/render/beam.ts`) clearly visible in dark corridors without washing out contrast.

5. **Verify**:
   - Check `du -sh public/assets` stays compact (<45 MB).
   - Ensure `vite build` copies `public/assets` into `dist/client/assets` (or `dist/client/`) and the Express server serves them cleanly with 200 OK.
   - Run `npm run typecheck && npm run build && npm run test:slice` (all must exit 0).