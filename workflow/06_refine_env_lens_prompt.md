The Step 05 rifle, gloved sleeve, hollow holo sight, and muzzle flash look WAY better — huge jump in realism.

Now looking at the same screenshots, the next biggest visual gap is the **environment textures, architectural detail, flashlight lighting, and bodycam lens** (src/render/textures.ts, src/render/level.ts, src/render/post.ts, src/game/game.ts, and src/render/humanoid.ts):

What looks wrong right now:
1. **Cartoonish inkblot wall stains**: The upper plaster walls and ceiling have huge repeating dark black Rorschach/inkblot patches on pale flat gray, and the lower tile wainscot looks like a flat dark uniform grid.
2. **Flat bare corridors**: Walls and doorways feel like bare untextured boxes — missing doorframe moldings/casings, baseboards, ceiling pipes/conduits, electrical boxes, and lived-in clutter/props (shipping container ribs in the warehouse, cardboard boxes, stacked supplies, furniture detail).
3. **Flashlight & lighting contrast**: The distant hallway wall is overly bright from ceiling lights while the immediate foreground feels flat and dim, instead of a moody dark interior where the player's **tactical weapon flashlight** carves a dramatic bright hotspot + soft spill + subtle volumetric haze cone through deep dark shadows.
4. **Bodycam lens feel**: Needs stronger authentic wide-angle fisheye barrel distortion (slight curvature on vertical doorframes/walls near screen edges), subtle edge chromatic aberration, realistic fine high-ISO sensor grain, and desaturated cold-neutral bodycam color grading.

Please refine these files:
1. **src/render/textures.ts**: Replace the giant black inkblot patches with photoreal gritty procedural textures — aged stained plaster/faded wallpaper with subtle vertical water streaks, grime darkening near floor/ceiling edges, fine plaster/concrete bump & roughness maps, worn matte concrete/wood/carpet floors, and realistic corrugated metal for warehouse structures.
2. **src/render/level.ts**: Add architectural trim & gritty interior detail (doorframe casings & hinges, baseboards, overhead ceiling conduits/pipes, fluorescent light cages, wall switches/junction boxes, scattered small cardboard boxes/debris near walls, corrugated ribs on warehouse crates/containers, and subtle warm practical accent lamps in side rooms so doorways frame silhouettes dramatically).
3. **src/game/game.ts & src/render/post.ts**:
   - Lower ambient fill and rebalance ceiling fluorescents so unlit corners stay dark and moody, while boosting the player's weapon-mounted SpotLight (crisp bright hotspot + wide soft spill cookie) and adding a subtle translucent volumetric flashlight beam cone / dust haze in front of the weapon light.
   - Upgrade `BodycamPass` in `src/render/post.ts` with realistic wide-angle fisheye barrel distortion, subtle lateral chromatic aberration toward the edges, refined fine film/sensor grain, natural dark optical vignette, and gritty desaturated bodycam tone mapping.
4. **src/render/humanoid.ts**: Give operators and hostiles sharper tactical silhouettes (matte dark plate carrier, helmet/balaclava, knee pads, rifle, and visible friendly shoulder/weapon flashlight beam) so teammates and hostiles read clearly in the flashlight beam.

Keep server collision/map bounds unchanged (pure visual/rendering/lighting improvements, or non-colliding decorative trim only), and verify with `npm run typecheck && npm run build && npm run test:slice`.