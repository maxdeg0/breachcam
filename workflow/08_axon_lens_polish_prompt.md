The Step 07 Poly Haven PBR textures, HDRI, real-time shadows, glTF props, and Soldier.glb characters are a MASSIVE leap — the corridor, warehouse containers, shelves, and rigged soldiers look genuinely gritty now!

I inspected the Step 07 screenshots closely against our photoreal Axon bodycam reference (ref_15.jpg and ref_70.jpg) and spotted four specific visual issues + the final bodycam lens pass we need:

1. **Fix the rifle surface & left wrist seam (`src/render/rifle.ts`)**:
   - Remove the `metal_plate` diamond tread-plate normal/ARM maps from the rifle (right now you can see diamond floor-plate bumps on the receiver and holo sight!). Instead use clean dark matte anodized gunmetal (`#16191e`–`#22262d`, subtle micro-grain procedural bump/roughness, low-medium metalness ~0.55) so the rifle reads like a real matte black tactical carbine catching crisp HDRI edge highlights.
   - Fix the left jacket sleeve / wrist / glove seam at the bottom of the frame (there is a visible gap/orange sliver at the wrist and a strange dark crescent shadow on the sleeve). Make it a solid, dark wrinkled matte tactical jacket cuff leading cleanly into a dark gloved hand gripping the handguard.

2. **Fix the seated hostage pose (`src/render/humanoid.ts`)**:
   - In the warehouse shot, the seated hostage has arms sticking straight out sideways in a T-pose. Rotate the hostage's shoulder/upper-arm/forearm bones down and forward so their arms rest naturally in front of their torso/lap (bound/hunched posture), and make sure hostile soldiers hold their rifles naturally at chest/shoulder level without clipping.

3. **Full Axon Bodycam Lens & Post-Processing (`src/render/post.ts` & `src/game/game.ts`)**:
   - **Bloom**: Add a real subtle bloom pass (either `UnrealBloomPass` or a fast thresholded separable glow/bloom pass in `BodycamPass`) so muzzle flashes, teammate flashlights, and overhead caged lamps have realistic optical halation/glow.
   - **Motion blur on turns**: Pass smoothed camera angular velocity (`uTurnVel` vec2 from yaw/pitch delta) into `BodycamPass` and apply subtle directional shutter motion blur when panning/turning quickly.
   - **Auto-exposure pumping**: Make the bodycam auto-exposure visibly pump/adapt like a real Axon sensor (briefly bright when sweeping from dark shadows onto a bright surface or firing, then smoothly settling over ~0.35–0.5s).
   - **Stronger fisheye + CMOS compression artifacts**: Slightly strengthen the wide-angle bodycam fisheye barrel curvature, add subtle 8×8 macro-block/chroma subsampling compression texture in dark shadows + fine high-ISO sensor grain, and add gentle organic chest-mount handheld sway/breathing.

4. **Verify**:
   - Run `npm run typecheck && npm run build && npm run test:slice` (all must exit 0).
   - Confirm no console errors and no regressions in 2-player multiplayer sync.