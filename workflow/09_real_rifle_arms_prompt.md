I reviewed our latest BREACHCAM screenshots side by side with the reference bodycam footage, and the biggest gap right now is still the first-person rifle and left arm — they still read as blocky procedural primitives, and the top rail blows out bright white under the flashlight.

Let's replace the procedural rifle and arm geometry in `src/render/rifle.ts` with real detailed CC-BY 3.0 glTF models:

1. **Download two real CC-BY 3.0 models via `scripts/fetch-assets.mjs`**:
   - **SCAR-H Tactical Rifle** (24,427 tris, Kristian M, Poly Pizza `https://poly.pizza/m/9A4jh0k82NZ`, CC-BY 3.0):
     - URL: `https://static.poly.pizza/80634683-67f8-40f2-ad86-0db9fcf5f0f4.glb`
     - Save to: `public/assets/models/scar_h.glb`
   - **Rigged FPS Arms** (2,432 tris, rigged with `Shirt`, `Skin`, `Glove` materials, J-Toastie, Poly Pizza `https://poly.pizza/m/XdHWM8uSAO`, CC-BY 3.0):
     - URL: `https://static.poly.pizza/39b81775-34e9-4894-ba1c-4870f71880c5.glb`
     - Save to: `public/assets/models/fps_arms.glb`
   - Run `node scripts/fetch-assets.mjs` to fetch them and verify both GLBs load cleanly.

2. **Create `CREDITS.md`** in the repo root documenting full attribution and licenses for all third-party assets we use:
   - Poly Haven CC0 textures, HDRI, and 3D props (`dirty_tiles`, `grey_plaster_02`, `concrete_floor_01`, `container_side`, `black_painted_planks`, `metal_plate`, `abandoned_tiled_room`, `ArmChair_01`, `Barrel_01`, `cardboard_box_01`, `ammo_box`, `Shelf_01`, `caged_hanging_light`)
   - Three.js `Soldier.glb` (Mixamo / Three.js examples)
   - "Scar-H" by Kristian M (`https://poly.pizza/m/9A4jh0k82NZ`), licensed under CC-BY 3.0
   - "Rigged Fps Arms" by J-Toastie (`https://poly.pizza/m/XdHWM8uSAO`), licensed under CC-BY 3.0

3. **Wire `scar_h.glb` and `fps_arms.glb` into `src/render/rifle.ts`**:
   - Inspect both GLBs' bounding boxes, orientation, mesh names, and bone hierarchy first (in a quick node script) so you orient, scale, and pivot them accurately on the first try.
   - Keep the existing procedural fallback ONLY while the GLBs are loading, then swap cleanly to the real GLB meshes once loaded (no double-drawn geometry!).
   - **Rifle materials**: Override the SCAR-H's flat materials with realistic dark matte anodized gunmetal PBR (`#1b1e22` primary receiver/rail, `#141619` barrel/grip/magazine, `#262a2e` subtle accent furniture, roughness `0.45–0.65`, metalness `0.45–0.65`, fine micro-grain normal/roughness map) so it catches realistic muted edge highlights under the flashlight without blowing out bright white or pink.
   - **Holographic optic**: Hide the SCAR-H's flip-up rear/front iron sights if they obstruct the sightline, and mount a crisp, slim, dark matte rectangular EOTech/Holosun-style holographic sight cleanly on the top Picatinny rail with clear slightly tinted glass and a fine red ring-and-dot reticle aligned for ADS.
   - **FPS Arms (`fps_arms.glb`)**: Style the `Shirt` material as a dark charcoal/black matte wrinkled tactical jacket sleeve (roughness `0.88`, metalness `0.0`, subtle fabric normal/bump texture), `Glove` as matte black tactical leather/neoprene (roughness `0.72`, metalness `0.05`), and `Skin` darkened/covered or realistic muted tone. Pose the rigged left arm & gloved hand so the sleeve enters from the bottom-left and the gloved left hand naturally grips the SCAR-H handguard/forend (just like a chest-mounted bodycam view), and keep the right hand on the pistol grip without blocking the camera.
   - Make sure the muzzle flash anchor (`muzzleWorld`), flashlight mount, recoil kick, reload tilt, sway, and ADS alignment all work cleanly with the new SCAR-H GLB.

4. **Verify**:
   - Run `npm run typecheck` and `npm run build`.
   - Take a quick headless Chromium verification screenshot of the viewmodel in the corridor to confirm the SCAR-H, optic, and gloved left arm are properly oriented, scaled, lit, and free of clipping or glowing white highlights. If the orientation/scale/pose looks off, adjust it before finishing.
