The SCAR-H and gloved arms in Step 09 are a huge jump — the rifle silhouette and matte finish look way more grounded now. I reviewed the full set of screenshots against the reference frames (`/workspace/minimax_m4_pitch/ref_15.jpg` and `ref_70.jpg`) and found five specific things we need to fix next so every angle looks realistic and readable:

1. **Tone down turn motion blur (`src/game/game.ts` and `src/render/post.ts`)**:
   - Right now `06_warehouse_enemy_ref70.png` and `07_hostage_rescue.png` are smeared into unreadable stepped ghost copies because `uTurnVel` clamps up to `0.04` (4% of screen width!) and doesn't ignore sudden yaw snaps.
   - Fix in `game.ts`:
     - If `Math.abs(wrapAngle(this.yaw - this.prevYaw)) > 0.45` or `Math.abs(this.pitch - this.prevPitch) > 0.35` (snap/respawn/teleport), reset `turnVel` to `(0, 0)` instead of smearing.
     - Decay `turnVel` much faster (`damp(28, dt)`), apply a deadzone so normal turns produce zero blur, and clamp `uTurnVel` tightly to at most `±0.007` X and `±0.005` Y so it only shows as a subtle brief shutter soften on genuinely fast flick turns.
   - In `post.ts`, keep the blur smooth and subtle (increase threshold to `dot(uTurnVel, uTurnVel) > 4e-6`) so frames are always crisp and readable.

2. **Fix the big red damage arc stuck mid-screen (`src/ui/hud.ts`, `src/styles.css`, `src/game/game.ts`)**:
   - Several shots have a giant bright red 260px arc sitting in the middle of the screen.
   - First, in `game.ts`, only call `this.hud.damageFrom(...)` and set `this.hurt` when the player actually lost health (actual damage `> 0`, not on 0-damage hits when `ENEMY_DAMAGE_SCALE=0`).
   - Second, replace the giant bright red mid-screen `.dmg` arc in `styles.css` / `hud.ts` with a much more realistic, subtle bodycam peripheral indicator (small faint dark-crimson edge chevron or brief subtle vignette pulse that fades cleanly within 0.25s) — never a thick bright red arc cutting across the middle of the frame.

3. **Fix the pink/sepia color grade -> neutral green-gray desaturated bodycam look (`src/render/post.ts`, `src/game/game.ts`, `src/render/level.ts`)**:
   - Compare our shots with `ref_15.jpg` and `ref_70.jpg`: ours look too pink/sepia, especially in walls, highlights, and bloom.
   - Shift `post.ts` to a neutral, slightly cool green-gray desaturated bodycam film grade: saturation ~`0.56–0.62`, cool-neutral green-gray balance `vec3(0.94, 1.01, 0.97)`, natural shadow roll-off, no pink/red cast.
   - Make the weapon flashlight neutral-cool white (`0xedf3ef`) rather than warm/pinkish, raise the bloom bright-pass threshold slightly so plain walls never bloom pink, and tone down the `uHurt` pink tint in `post.ts` so taking damage doesn't wash the whole screen pink.
   - Also keep the HUD super clean and minimal like real bodycam footage.

4. **Polish the optic hood and sleeve shading (`src/render/rifle.ts`)**:
   - In our latest corridor shot, the holographic optic's top bar looks slightly detached without crisp side pillars. Build a clean, closed, slim matte-black rectangular EOTech/Holosun aluminum frame (bottom rail mount + thin left & right vertical pillars + thin top hood) framing the clear slightly tinted glass and fine red reticle — matching the iconic rectangular optic in `ref_15.jpg` and `ref_70.jpg`.
   - Call `computeVertexNormals()` on the `fps_arms.glb` sleeve/glove meshes (or smooth normals) so the dark tactical jacket sleeve looks naturally folded rather than faceted low-poly.

5. **Upgrade the warehouse (`ref_70`) atmosphere & enemy visibility (`src/render/level.ts`, `src/game/game.ts`)**:
   - Make the warehouse section feel genuinely like `ref_70.jpg`:
     - Tall, atmospheric haze-filled industrial space (add subtle volumetric haze/fog density and soft overhead practical light pools / subtle volumetric overhead light cones in the warehouse so the tall room reads with real depth).
     - Prominent rust-brown/red corrugated shipping containers (using the Poly Haven `container_side` PBR texture with subtle stenciled markings), stacked `cardboard_box_01` boxes on and around the containers, `Shelf_01` metal storage racks stocked with props/crates, wooden pallets, and dark concrete ceiling with pipes/beams.
     - Ensure the `Soldier.glb` enemies in the warehouse and living room are properly lit and clearly readable (e.g. a subtle rim/ambient readability in the warehouse haze and clear silhouette under the flashlight, without looking cartoonish).

6. **Verify everything**:
   - Run `npm run typecheck`, `npm run build`, and `npm run test:slice` (all must pass with exit 0).
