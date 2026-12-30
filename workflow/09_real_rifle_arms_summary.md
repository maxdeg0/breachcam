# Step 09 Summary: Real CC-BY Rifle (SCAR-H) & Rigged FPS Arms GLBs

- **Model**: `MiniMax-M4` via `https://api.minimax.io/anthropic`
- **Recording**: `/workspace/bodycam_fps/recordings/09_real_rifle_arms.cast`
- **Time**: 619s | **Turns**: 20 | **Tools**: 19 | **Cost (cumulative session)**: $48.30

## Summary
The SCAR-H and rigged arms are in and verified. `npm run typecheck` and `npm run build` exit 0, and `npm run test:slice` also passes (33 of 33). The headless run loads both GLBs with no console errors.

**Assets**
- `scripts/fetch-assets.mjs` now also fetches the two Poly Pizza GLBs: `scar_h.glb` (777 kB) and `fps_arms.glb` (263 kB). `public/assets` is 25 MB in total, and the server serves both with 200.
- `CREDITS.md` lists every third-party asset with licence and author: the Poly Haven sets with authors from the Poly Haven API, the three.js `Soldier.glb`, and the two CC-BY 3.0 models with their Poly Pizza pages. It also notes that the CC-BY models are used in modified form (materials replaced, sights hidden, arms re-posed).

**What the inspection showed**
- **SCAR-H**: lies along +X with the muzzle at +X, 9.8 units long, and 20 flat-shaded meshes with no UVs. I rotate it to point down −Z and scale it 0.1 (0.98 m).
- **Arms**: reach along +X, with bones `UpperArm.L` / `LowerArm.L` / `Hand.L` and `.R.001` variants. GLTFLoader strips the dots from those names, so the lookup uses the sanitized forms.

**Wiring** (`src/render/rifle.ts`, `src/game/game.ts`)
- **Fallback**: the procedural rifle and hands show until both GLBs have loaded; then they are hidden and the real meshes are shown, so nothing is drawn twice. If either file fails to load, the procedural set stays.
- **Rifle finish**: the model's flat materials are replaced by dark anodized gunmetal (`#1b1e22` receiver and rail, `#141619` barrel/grip/magazine, `#262a2e` furniture) with the procedural micro-grain maps. The rail reads mid-grey under the flashlight instead of white.
- **Optic**: the SCAR-H's three iron-sight meshes are hidden, and the slim holo sight sits on the rail with its reticle on the camera axis in ADS.
- **Arms**: a two-bone IK per arm places the shoulders off-frame, the left wrist under the handguard and the right wrist at the pistol grip. The left hand moves to the magazine during a reload.
- **Arm materials**: shirt is dark charcoal matte (0.88 roughness), glove is matte black (0.72, metalness 0.05). The model's bare skin is covered by a dark base layer rather than left as skin tone, because it showed up as pale blocks.
- **Anchors**: the flash, smoke and flash light now use the SCAR-H's measured muzzle. Recoil, sway, reload tilt and the weapon light are unchanged.

**Not verified**
- **Motion**: at about 1.5 fps software rendering I only judged stills, so recoil and sway with the new model are unchecked in motion.
- **Left-hand grip**: the hand sits under the handguard, but I did not inspect the finger wrap closely.
- **Right forearm in ADS**: it shows as a plain tube to the lower right of the rifle.
