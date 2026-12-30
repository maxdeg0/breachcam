# BREACHCAM — Technical Architecture & Implementation Plan

**Status:** Step 01–02 (design only, no game code written yet)
**Target:** Step 03 = vertical slice proving 2 live browser clients syncing + SQLite writes
**Last updated:** 2026-12-30

---

## 0. Environment facts & key decisions

Verified on this machine before planning:

| Fact | Value |
|---|---|
| Node.js | v24.24.0 (npm 11.21.2) |
| `node:sqlite` | Loads; exposes `DatabaseSync`, `StatementSync` → **no native module needed** |
| Registry reachable | yes (versions below are current as of today) |

**Decisions that shape everything else**

| # | Decision | Why |
|---|---|---|
| D1 | **One package, one `node_modules`** at `/workspace/bodycam_fps`. Client (`src/`), server (`server/`), and isomorphic code (`shared/`) in one TS project. | Lean; shared protocol/map types cannot drift. |
| D2 | **DB = built-in `node:sqlite`** (`DatabaseSync`), WAL mode. Fallback to `better-sqlite3` only if run on Node < 22.5. | Zero native compile, zero extra deps. Node 24 prints an `ExperimentalWarning` for `node:sqlite` — harmless, suppressed from stderr in `server/db/index.ts`. |
| D3 | **Map is data in `shared/map.ts`** (AABBs, spawns, lights, nav nodes). Client builds meshes from it; server does collision, LOS, hitscan and AI pathing from the *same* data. | Makes "authoritative server" real without a physics engine or duplicated level files. |
| D4 | **Co-op PvE** (operators vs. AI hostiles, friendly fire off). `matches.winner_name` = MVP callsign on success, `"HOSTILES"` on failure. | Spec has AI enemies + hostage; "winner" needs a definition. Flagged as an open decision in §8. |
| D5 | **JSON over `ws`** (no binary codec). 20 Hz snapshots, 30 Hz server sim. | ≤ 4 players + ≤ 8 enemies is trivially small; JSON stays debuggable. |
| D6 | **Trust model:** client owns its camera feel (position/yaw/pitch sent to server); server owns everything with gameplay consequence — ammo, hits, damage, enemy/hostage state, kills, match lifecycle, DB. Server validates movement (speed cap + AABB collision) and shots (origin near server-known position, fire-rate, ammo, wall occlusion). | Full server-side movement prediction is overkill for a 4-player co-op; this closes the obvious cheats (teleport, wall-clip, rapid fire, infinite ammo) at low cost. Documented honestly as *server-authoritative with client-trusted aim*. |
| D7 | **No asset files.** All textures (canvas), models (primitive assemblies), and audio (WebAudio synthesis) are procedural. | Lean repo, no licensing, instant load. |
| D8 | **WebGLRenderer** (not WebGPU), Three.js r188. | Broad compatibility, works under headless SwiftShader for automated screenshots. |
| D9 | Single Node process hosts HTTP + WS on one port (`3000`). Vite dev server (`5173`) proxies `/api` and `/ws`. Production: same server serves `dist/client`. | One URL for players; no CORS. |

**Conventions:** Three.js right-handed, **Y up**, metres. Yaw rotates about Y, `yaw = 0` looks down −Z, positive yaw turns left (CCW from above); pitch positive = up, clamped ±85°. Vectors in messages are `[x, y, z]` number arrays.

---

## 1. Directory structure & single `package.json`

```
/workspace/bodycam_fps/
├── ARCHITECTURE_PLAN.md
├── package.json                  # the ONLY package.json
├── package-lock.json
├── tsconfig.json                 # base compiler options (strict)
├── tsconfig.client.json          # src/ + shared/  (noEmit; Vite transpiles)
├── tsconfig.server.json          # server/ + shared/ (emit → dist/server)
├── vite.config.ts                # outDir dist/client, proxy /api + /ws → :3000
├── index.html                    # Vite entry (canvas + DOM overlay roots)
├── .gitignore                    # node_modules, dist, data/*.db*, .env
│
├── shared/                       # imported by BOTH client and server (pure TS, no DOM/node APIs)
│   ├── constants.ts              # tick rates, speeds, weapon + enemy tuning, limits
│   ├── protocol.ts               # message discriminated unions + type guards
│   ├── math.ts                   # clamp, lerpAngle, vec3 helpers, seeded RNG
│   ├── map.ts                    # MapDef: boxes, doors, props, spawns, lights, nav graph
│   └── collision.ts              # circle-vs-AABB resolve, ray-vs-AABB, LOS, capsule hits
│
├── server/
│   ├── index.ts                  # bootstrap: http.Server + express + ws + db + shutdown
│   ├── config.ts                 # env parsing (PORT, DB_PATH, TICK_RATE, SNAP_RATE…)
│   ├── db/
│   │   ├── index.ts              # open DatabaseSync, pragmas, run migrations
│   │   ├── schema.ts             # DDL strings + migration list (versioned)
│   │   └── repo.ts               # prepared statements: players, matches, match_players
│   ├── rest/routes.ts            # /api/health, /lobbies, /leaderboard, /matches, /players/:username
│   ├── net/
│   │   ├── wsServer.ts           # upgrade handling, per-socket send/parse/validate/rate-limit
│   │   ├── lobbyManager.ts       # rooms, room codes, quick-join, roster, lifecycle
│   │   └── matchSession.ts       # one running match: tick loop, snapshot build, events, results
│   ├── sim/
│   │   ├── world.ts              # match state container (players, enemies, hostage, clock)
│   │   ├── player.ts             # movement validation, ammo/reload, fire handling
│   │   ├── enemyAI.ts            # FSM + nav-graph pathing + LOS + firing
│   │   ├── hostage.ts            # secure interaction state machine
│   │   └── nav.ts                # A* over shared nav graph
│   └── util/ (ids.ts, rateLimit.ts, logger.ts)
│
├── src/                          # client
│   ├── main.ts                   # boot: create App, wire UI ↔ net ↔ game
│   ├── styles.css                # HUD + lobby + results (dark tactical, monospace)
│   ├── core/
│   │   ├── app.ts                # top-level state machine (BOOT→LOBBY→MATCH→RESULTS)
│   │   ├── loop.ts               # rAF loop, dt clamp, fixed-rate send accumulator
│   │   ├── input.ts              # keyboard/mouse/PointerLock, bindings
│   │   └── events.ts             # tiny typed emitter
│   ├── net/
│   │   ├── netClient.ts          # WebSocket wrapper, reconnect, typed send/recv, ping
│   │   └── remoteWorld.ts        # snapshot buffers + interpolation for players/enemies/hostage
│   ├── game/
│   │   ├── localPlayer.ts        # movement, collision, stance, sprint
│   │   ├── weaponController.ts   # fire rate, ammo, reload, ADS, recoil state
│   │   ├── cameraRig.ts          # head-bob, breathing, sway, recoil, hurt shake
│   │   └── interactions.ts       # E-to-rescue logic
│   ├── render/
│   │   ├── renderer.ts           # WebGLRenderer, RTs, light pool, render order
│   │   ├── post/bodycamPass.ts   # full-screen shader + uniforms
│   │   ├── textures/proceduralTextures.ts   # canvas generators → {map, normalMap, roughnessMap}
│   │   ├── world/levelBuilder.ts # MapDef → merged meshes, doorframes, props, practical lights
│   │   ├── world/fixtures.ts     # flickering light fixtures (emissive mesh + pooled PointLight)
│   │   ├── weapon/rifle.ts       # procedural rifle + hands, red-dot, weapon light
│   │   ├── weapon/viewmodel.ts   # pose springs: recoil, sway, bob, ADS, sprint, reload
│   │   ├── entities/humanoid.ts  # shared low-poly operator/hostile/hostage builder
│   │   ├── entities/remoteOperator.ts, enemy.ts, hostage.ts
│   │   └── fx/muzzleFlash.ts, tracers.ts, decals.ts, shells.ts, dustMotes.ts
│   ├── audio/audio.ts            # WebAudio synth: shots, steps, reload, hum, heartbeat
│   └── ui/
│       ├── lobby.ts              # callsign, create/join/quick-join, lobby list, leaderboard, DEPLOY
│       ├── hud.ts                # REC overlay, ammo, health, objective, killfeed, prompts
│       ├── results.ts            # post-match stats overlay
│       └── api.ts                # fetch helpers for REST
│
├── scripts/
│   ├── dev.mjs                   # spawns tsx-watch server + vite (no `concurrently` dep)
│   ├── smoke-slice.mjs           # headless 2-client end-to-end test (Step 03 gate)
│   └── db-reset.mjs              # delete DB file (dev only)
│
├── data/breachcam.db             # created at first boot (WAL files alongside)
├── public/                       # static passthrough (favicon only)
├── dist/                         # build output (client/, server/)
│
└── (pre-existing, NOT ours — leave untouched, gitignore)
    run_m4_step.mjs, workflow/, shots/, recordings/
```

### `package.json` (planned)

```jsonc
{
  "name": "breachcam",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.12" },
  "scripts": {
    "dev":         "node scripts/dev.mjs",          // server (:3000) + vite (:5173)
    "dev:server":  "tsx watch server/index.ts",
    "dev:client":  "vite",
    "build":       "vite build && tsc -p tsconfig.server.json",
    "start":       "node dist/server/server/index.js",   // serves dist/client + API + WS on :3000
    "typecheck":   "tsc -p tsconfig.client.json --noEmit && tsc -p tsconfig.server.json --noEmit",
    "db:reset":    "node scripts/db-reset.mjs",
    "test:slice":  "node scripts/smoke-slice.mjs"
  },
  "dependencies": {
    "three": "^0.188.0",
    "express": "^5.3.0",
    "ws": "^8.23.4"
  },
  "devDependencies": {
    "@types/three": "^0.188.0",
    "@types/express": "^5.0.6",
    "@types/ws": "^8.18.2",
    "@types/node": "^24.19.5",     // matches Node 24 runtime
    "typescript": "^7.1.2",        // native tsc: type-check + server emit only
    "tsx": "^4.23.18",             // run/watch TS server in dev (esbuild-based)
    "vite": "^8.4.6"
  }
}
```

**Total: 3 runtime deps, 7 dev deps.** No physics engine, no ORM, no validation lib, no UI framework, no test framework.

**TypeScript layout rules**
- `tsconfig.json` (base): `strict`, `noUncheckedIndexedAccess`, `target ES2022`, `verbatimModuleSyntax`.
- `tsconfig.client.json`: `lib: ["ES2022","DOM"]`, `moduleResolution: "bundler"`, `noEmit`, include `src/`, `shared/`.
- `tsconfig.server.json`: `module/moduleResolution: "NodeNext"`, `rootDir: "."`, `outDir: "dist/server"`, `types: ["node"]`, include `server/`, `shared/`.
- **All relative imports in `server/` and `shared/` use explicit `.js` extensions** (required by NodeNext ESM; Vite resolves them fine).
- Vite and tsx transpile; `tsc` is only for type-checking and the server build.

**Dev ports:** server `http://localhost:3000` (REST + `ws://…/ws`), client `http://localhost:5173`. Client connects to `ws://${location.host}/ws` and fetches `/api/...` — identical code in dev and prod.

**Server env (all optional):** `PORT=3000`, `HOST=0.0.0.0`, `BREACHCAM_DB=data/breachcam.db`, `TICK_RATE=30`, `SNAP_RATE=20`, `MAX_PLAYERS=4`.

---

## 2. Rendering, textures, weapon, bodycam post-processing

### 2.1 Renderer & frame pipeline

```
frame():
  1. renderer.setRenderTarget(sceneRT)        // HalfFloat, linear HDR, depth buffer, mipmaps
  2. renderer.render(worldScene, camera)      // level, entities, lights, flashlight shadows
  3. renderer.clearDepth()
  4. renderer.render(viewScene, viewCamera)   // first-person rifle + hands, own FOV, no wall clipping
  5. renderer.setRenderTarget(null)
  6. renderer.render(postScene, postCamera)   // bodycamPass full-screen triangle
```

- `WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })`, `renderer.toneMapping = NoToneMapping` (tone mapping happens in the bodycam pass), `shadowMap.type = PCFSoftShadowMap`, `pixelRatio = min(devicePixelRatio, 1.5)`.
- `sceneRT`: `WebGLRenderTarget(w, h, { type: HalfFloatType, depthBuffer: true })` with `generateMipmaps = true` (used later for GPU auto-exposure). FXAA or MSAA `samples: 4` is a Step 04+ toggle.
- **World camera:** `PerspectiveCamera(fov 78, near 0.05, far 70)`; ADS lerps to 55. Fog: `FogExp2(0x000000, 0.045)` — pitch-dark falloff beyond the flashlight.
- **Viewmodel camera:** separate `PerspectiveCamera(fov 50, near 0.01, far 5)` so the rifle does not distort with world FOV and never clips into walls.
- **Light budget (constant counts → no shader recompiles):** Three.js recompiles materials when the *number* of lights changes, so all lights are created once and pooled; unused ones sit at `intensity = 0`.
  - 1 × shadow-casting `SpotLight` (local flashlight), shadow map 1024².
  - 6 × pooled `PointLight` for practical fixtures — each frame the 6 nearest fixtures to the camera own the lights; the rest keep only their emissive bulb mesh (with bloom they still "read" as lit).
  - up to 3 × `SpotLight` (no shadows) for remote operators' flashlights.
  - 3 × pooled `PointLight` for muzzle flashes (1 frame + 50 ms decay).
  - `AmbientLight` ≈ 0.015–0.03 and a `HemisphereLight` at near-zero, just enough that silhouettes are not pure black.
- Viewmodel scene lighting is separate: a dim ambient + a "bounce" fill light whose intensity is driven by a single raycast from the camera (close wall in the beam → more bounce) + muzzle-flash light.

### 2.2 Procedural textures (`textures/proceduralTextures.ts`)

All textures are generated on `<canvas>` at boot from a seeded RNG (`mulberry32`) so every client sees identical surfaces. Each generator returns `{ map, normalMap, roughnessMap }` as `CanvasTexture` (`RepeatWrapping`, mipmaps, anisotropy 4–8, `colorSpace = SRGBColorSpace` for albedo only). Normal maps are derived from a height field by Sobel on `ImageData`.

| Texture | Size | Technique |
|---|---|---|
| `tile` (corridor floor/wall) | 1024² | Grid of 8×8 tiles; per-tile value jitter; dark grout lines (height dip → normal); fbm grime overlay; a few cracked/chipped tiles via threshold masks; roughness: tiles glossy 0.35, grout 0.9, grime rougher |
| `concrete` | 512² | 5-octave value-noise fbm in grey; pores (random dark specks); vertical water stains (stretched noise); formwork seam lines |
| `plaster` (peeling) | 512² | Base off-white/yellowed fbm; peel mask = thresholded low-frequency noise with ragged edges → reveals darker concrete layer underneath with a height step; hairline cracks (random-walk lines) |
| `wood` (doors/frames/crates) | 512² | Stretched noise along one axis for grain; plank seams; knots (radial distortion); dark varnish; edge wear |
| `metal` (shelves, weapon) | 256² | Brushed streak noise; scratches; rust blotches (thresholded fbm, orange-brown) |
| `grimeDecal` / `bulletHole` | 128² | Radial alpha gradients (for decals) |

World-consistent UVs: box faces get UVs = world-space extents / texture world size (e.g. tile texture covers 2 m × 2 m), so texel density is uniform across the level.

Boot cost target: < 400 ms total on a laptop; show "INITIALIZING OPTICS…" in the lobby.

### 2.3 Level construction (`world/levelBuilder.ts`)

Input is `MAPS.compound_v1` from `shared/map.ts`:

```ts
interface MapDef {
  name: string;
  boxes:   { min:[x,y,z], max:[x,y,z], mat: MatId, collide: boolean, cast?: boolean }[];
  doors:   { pos:[x,y,z], axis:'x'|'z', width:number, height:number, open:number /*0..1 static*/ }[];
  props:   { kind:'crate'|'shelf'|'table'|'mattress'|'chair'|'barrel', pos, rotY, size }[];
  spawns:  { pos:[x,y,z], yaw:number }[];          // operator spawn points
  enemies: { pos, yaw, patrol:[number /*nav node id*/] }[];
  hostage: { pos:[x,y,z], yaw:number };
  lights:  { pos, color, intensity, flicker: 0|1|2, radius }[];
  nav:     { id:number, pos:[x,y,z], links:number[] }[];
}
```

- For each box: emit visible faces (skip faces fully hidden by adjacent boxes / outside the map), world-scale UVs, push to a per-material geometry list, then `mergeGeometries` → **one mesh per material** (≈ 6–8 draw calls for the whole level). `castShadow/receiveShadow` true for walls/props.
- **Corridor wainscot:** corridor walls are split into a tiled lower box (0–1.3 m) and plaster above, with a thin dark trim strip.
- **Doorways** are gaps between wall boxes; the builder adds a wooden doorframe (3 boxes) around each gap and a static door leaf rotated by `open` (ajar/half-open; no door physics in v1). Door leaves with `open < 0.15` add a collider box.
- **Props:** crate = wood-textured box with edge battens; shelf = metal frame + 3–4 planks; all props add collider boxes to the shared list (so the server also collides/bullets against them).
- **Fixtures:** ceiling fluorescent tube (emissive box, flickering material intensity) at each `lights[]` entry; pooled PointLights are assigned to the nearest ones. Flicker: per-fixture state machine (steady / buzz-stutter / dead) driven by seeded noise; both emissive and light intensity follow the same curve.
- **Atmosphere polish (Step 04+):** dust motes (additive `Points` volume around the camera, brightness modulated by flashlight cone), bullet-hole decals, shell casings, exit signage emissive.

### 2.4 First-person weapon (`weapon/rifle.ts`, `weapon/viewmodel.ts`)

**Model** — a `THREE.Group` of primitives, metal/polymer materials using the `metal` texture and dark flat colors; ~0.85 m long, origin at the pistol grip:
- upper + lower receiver (boxes with chamfer approximations), magazine well + curved magazine (3 box segments), pistol grip, trigger guard, buffer tube + stock, handguard with 6–8 rail teeth (small boxes) + M-LOK slots, barrel + muzzle brake (cylinders), gas block, charging handle, ejection port (dark inset), fire selector, sling loop.
- **Red-dot optic:** housing (hollow tube/box frame), tinted lens (transparent plane), and a **red dot** rendered as a small additive-blended emissive disc positioned on the lens plane; collimated feel achieved by placing the dot far along the bore axis (e.g. 30 m in viewmodel space, scaled) and clipping it to the lens window with a stencil/scissor-like trick — Step 03 starts with a simple lens-plane emissive dot and a center-screen ADS alignment, and the collimated version is a Step 04 polish item.
- **Weapon light:** cylinder on the right-side rail; its lens glows when the flashlight is on.
- **Hands:** two gloved forearms (capsule forearm + boxy glove with finger blocks) gripping the pistol grip and handguard; dark fabric/glove materials.
- Rear + front backup iron sights (folded).

**Poses** — all procedural, driven by critically damped springs (no animation clips):
- **Hip pose:** offset `(0.16, −0.17, −0.38)`, slight inward yaw.
- **ADS pose:** optic axis exactly on the camera center line; world FOV 78 → 55, viewmodel FOV 50 → 42; sway amplitude ×0.25; bob ×0.35.
- **Sprint pose:** rifle lowered and canted ~25° roll, 12° yaw.
- **Recoil kick:** per shot impulse to springs — position z +0.035 m back, pitch +1.6° up, random yaw ±0.5°, roll ±0.8°; fast attack, ~120 ms spring recovery; camera gets a smaller independent pitch kick (0.9°) that accumulates into a climbing recoil pattern and partially recovers. FOV punch +1.5° for 60 ms.
- **Sway:** weapon lags behind mouse deltas (target offset ∝ −Δyaw/−Δpitch, spring-smoothed), plus idle breathing drift.
- **Bob:** synced to the camera-rig stride phase; figure-8 path, amplitude 6 mm hip / 2 mm ADS.
- **Reload (2.2 s):** keyframed transform track evaluated procedurally: 0–0.35 s tilt rifle (roll −25°, pitch +12°) and left hand moves to mag; 0.35–0.9 s mag drops out (translate down 0.25 m + fade); 0.9–1.5 s new mag inserted (reverse); 1.5–1.9 s hand to charging handle/bolt release, small jolt; 1.9–2.2 s return to hip. Ammo refills at 1.6 s server-side and client-side.
- **Fire visuals:** muzzle flash = 2–3 crossed additive quads with a procedurally drawn star texture, random roll + scale, visible 1 frame with 40 ms fade; pooled PointLight flash (warm, intensity spike, distance 9 m) lighting the room for a moment; shell ejection (instanced brass cylinders with simple ballistic motion, 12 pooled); optional thin tracer streak.
- **Flashlight:** `SpotLight(color 0xdfe8ff, angle 0.42 rad, penumbra 0.5, distance 32, decay 1.6)` attached at the weapon-light position, target along the bore/crosshair direction with a small lag (sway follow) so the beam visibly trails the aim. `castShadow = true`, 1024², `shadow.bias = -0.0005`, `normalBias = 0.02`, near 0.2 / far 32. A procedural **cookie** (`SpotLight.map`: hotspot + faint concentric rings + slight asymmetry) sells the real flashlight look. Toggle `F` with a click sound and a 60 ms fade.
- Because the viewmodel is in a separate scene, the flashlight spot is created in the world scene at the same world transform.

### 2.5 Bodycam post-processing (`post/bodycamPass.ts`)

A single full-screen triangle with a `ShaderMaterial`; the HUD text is DOM, not shader. Uniforms: `tScene, uRes, uTime, uBarrel, uCA, uVignette, uGrain, uExposure, uAds, uHurt, uStatic`.

```glsl
precision highp float;
uniform sampler2D tScene;      // linear HDR scene (HalfFloat)
uniform vec2  uRes;
uniform float uTime, uBarrel, uCA, uVignette, uGrain, uExposure, uAds, uHurt, uStatic;
varying vec2 vUv;

float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

// Barrel/fisheye. Renormalised by the corner radius so the frame never samples outside [0,1].
vec2 barrel(vec2 uv, float k){
  vec2 c = uv - 0.5; float r2 = dot(c, c);            // r2 max = 0.5 at corners
  return 0.5 + c * (1.0 + k * r2) / (1.0 + k * 0.5);  // centre magnified, edges compressed
}

void main(){
  vec2 uv = barrel(vUv, uBarrel * (1.0 - 0.5 * uAds));
  vec2 d  = uv - 0.5; float r2 = dot(d, d);

  // radial chromatic aberration, stronger toward the corners
  vec2 ca = d * uCA * (0.35 + 2.4 * r2);
  vec3 col = vec3(texture2D(tScene, uv + ca).r, texture2D(tScene, uv).g, texture2D(tScene, uv - ca).b);

  col *= uExposure;
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);   // ACES-ish shoulder
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  float lum = dot(col, vec3(0.299, 0.587, 0.114));

  col *= mix(1.0, smoothstep(0.80, 0.22, length(d) * 1.15), uVignette);     // dark vignette
  float n = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * vec2(913.0, 517.0)) - 0.5;
  col += n * uGrain * (1.0 - 0.65 * lum);                                   // sensor grain, heavier in shadows
  col = mix(col, vec3(lum), 0.6 * uHurt) * (1.0 - 0.5 * uHurt * smoothstep(0.15, 0.6, r2 * 2.0)); // damage
  col += (hash12(vec2(floor(vUv.y * uRes.y / 3.0), floor(uTime * 60.0))) - 0.5) * uStatic;        // interference lines
  gl_FragColor = vec4(col, 1.0);
}
```

**Tuning targets:** `uBarrel ≈ 0.14` (subtle, less in ADS), `uCA ≈ 0.004`, `uVignette ≈ 0.85`, `uGrain ≈ 0.055`, `uExposure ≈ 1.0` baseline.

**Exposure (sensor feel):** Step 03 uses CPU-driven exposure (flashlight on/off, muzzle-flash dip, slow adaptation timer). Step 04+ moves to GPU auto-exposure: the scene RT has mipmaps, so the same pass reads average luminance with `textureLod(tScene, vec2(0.5), 12.0)` and smooths it through a 1×1 ping-pong target — no CPU readback. This gives the authentic "sensor blows out when the beam hits a near wall, then recovers" behaviour.

**Bloom (Step 04+):** a 2-level quarter-res blur of the HDR scene added before tone mapping, so flashlight hot spots, fixtures and muzzle flashes glow.

### 2.6 Camera rig (`game/cameraRig.ts`)

Bodycam is chest/shoulder-mounted, not eye-locked: the camera is at eye height 1.62 m (crouch 1.02 m) with procedural motion layered on top:

- **Stride bob:** phase advances with distance travelled (stride length 0.75 m walk / 1.1 m sprint); vertical `sin(2φ)·A_y`, lateral `sin(φ)·A_x`, roll `sin(φ)·A_r`; amplitudes: walk (A_y 0.028, A_x 0.018, A_r 0.6°), sprint ×1.9, crouch ×0.6, ADS ×0.35. Footstep audio triggers at each half-cycle.
- **Breathing:** slow 0.25 Hz vertical drift (±3 mm) + pitch ±0.15°, larger after sprinting (exertion factor).
- **Handheld noise:** low-frequency 2D value noise on yaw/pitch (±0.25°) and roll (±0.5°), always on.
- **Strafe lean:** roll toward strafe direction (1.2°), smoothed.
- **Recoil:** additive pitch/yaw kick with spring recovery (see §2.4).
- **Hurt shake:** decaying random rotation impulse scaled by damage.
- **Idle breathing sway + weapon sway** are separate from the camera so the gun and the view move differently — this is what makes it read as bodycam rather than a floating gun.

### 2.7 Entities (`entities/humanoid.ts`)

One procedural low-poly humanoid builder used for all characters: torso, pelvis, head, upper/lower arms and legs (boxes/capsules), with variants:
- **Hostile:** dark jacket, balaclava/hood, AK-style rifle (box cluster). Animations: procedural walk cycle (leg/arm swing from phase), aim pose when attacking, hit flinch, death = fall-back/fall-forward rotation tween over 0.45 s to lying, then static corpse.
- **Remote operator:** helmet, plate carrier, rifle with weapon light; nameplate sprite (callsign) above the head; own SpotLight flashlight (no shadow) + muzzle-flash light on `shot` events.
- **Hostage:** kneeling/seated pose, hooded head, hands bound; "rescued" pose = hands free, head up.
- Hit zones (server-side, mirrored on the client only for debug): head sphere r 0.14 at y 1.62; torso capsule y 0.95–1.45, r 0.24; legs box y 0–0.95, half-width 0.2.
- Remote entities are interpolated (§6.3) with shortest-arc yaw lerp.

### 2.8 Audio (`audio/audio.ts`)

WebAudio synthesis, no files: rifle shot (noise burst through bandpass + low sine thump + short tail convolution-free decay), distant enemy shots (lowpassed, quieter by distance), footsteps (filtered noise ticks), reload (clicks at keyframe times), flashlight click, fixture buzz/hum loop, room tone (very low brown noise), heartbeat when health < 35, hit marker tick, UI beeps. Positional audio via `PannerNode` for remote events.

---

## 3. Server simulation & authority model

### 3.1 Ticks & loops

- **Sim tick 30 Hz** (`setInterval` with drift compensation; a fixed-step accumulator so logic is frame-rate independent): enemy AI, enemy firing, hostage timers, player respawn timers, match clock, countdown.
- **Snapshot broadcast 20 Hz**: per-room loop builds one snapshot and sends it to each member (with a per-player `me` tail).
- **Player state ingest:** processed on arrival (validated immediately), stored for the next snapshot.
- Rooms are simulated only while `status ∈ {countdown, live, ended}`.

### 3.2 Player state validation (server)

Server keeps for each player: `pos`, `yaw`, `pitch`, `flags`, `hp`, `ammo`, `reserve`, `reloadEndsAt`, `lastShotAt`, `lastFireSeq`, `respawnAt`.

On `state`:
1. Sanitize numbers (finite, clamp pitch ±85°, yaw wrapped).
2. Speed check: `|Δpos| ≤ maxSpeed(dt) × 1.3 + 0.25 m` where maxSpeed depends on the claimed flags (sprint 5.6, walk 3.2, crouch 1.8 m/s) and dt = now − last accepted time (clamped 0–0.5 s).
3. Collision: resolve the new position against map AABBs with the shared `resolveCircleVsAABBs` (radius 0.35) → walls are authoritative.
4. If the corrected position differs from the claimed one by > 0.3 m, send `correct` to that client (client lerps to it over 100 ms).
5. Store. (Y is snapped to floor height; no jumping in v1.)

### 3.3 Fire handling (server)

On `fire {id, o, d}`:
1. Player must be alive, match `live`, not reloading, `ammo > 0`.
2. Rate limit: `now − lastShotAt ≥ 60 ms` (client fires at 700 RPM = 85.7 ms); drop otherwise. Ignore duplicate `id ≤ lastFireSeq`.
3. Origin check: `|o − serverPos| ≤ 2.0 m`, else use server position (prevents shooting through walls from outside the map).
4. Normalize `d`; raycast against enemies' hit zones and map AABBs; nearest hit wins (walls block bullets).
5. Damage: head 100 (instant kill), torso 34, legs 22; enemy hp 100. Friendly fire off.
6. Increment `shots_fired`; if an enemy was hit, `shots_hit`.
7. `ammo -= 1`; broadcast `shot` with hit result to the room (shooter's client uses it for hit marker; others for muzzle flash/tracer/audio).

Reload: server-side 2.2 s timer; on completion `ammo = min(30, ammo + reserve)`.

### 3.4 Enemy AI (server, `sim/enemyAI.ts`)

FSM per enemy at 30 Hz:
- `IDLE/PATROL` — walk between patrol nav nodes at 1.2 m/s.
- `ALERT` — heard a gunshot within 30 m (i.e. anywhere nearby) or saw a player briefly: face/move toward the noise location (nearest nav node) for up to 6 s.
- `CHASE` — has target (visible player or last-known position): path with A* over the nav graph to the node nearest the target, then direct approach with collision sliding when LOS exists; speed 2.8 m/s.
- `ATTACK` — LOS to a player within 18 m: stop/strafe, reaction delay 0.45 s, then 3-round bursts at 500 RPM; each shot: hit chance = `base 0.5 × distanceFactor × stanceFactor (crouch 0.7) × movementFactor (sprinting 1.25, ADS 0.9)`, capped at 0.85; damage 14. Broadcasts `enemy_shot` (origin/dir/hit player) for remote visuals/audio.
- `DEAD` — removed from targeting; stays in snapshots as a corpse.

Perception: vision cone 110°, range 22 m, LOS ray vs. map AABBs from enemy eye (1.6 m) to player eye; darkness is *not* modelled for AI in v1 (flashlight discipline is cosmetic). Enemy count = `3 + players` (max 8), placed at `map.enemies` spawn points.

### 3.5 Hostage & match lifecycle

- Hostage states: `held` → `securing` (rescuerId, progress 0→1 over 1.5 s; rescuer must stay within 2.2 m and alive) → `rescued` (rescuerId). Or `failed` is implied by match end.
- **Success:** hostage rescued → 4 s outro → `match_end {result:'success'}` → DB finalize.
- **Failure:** all operators down at the same time (respawn takes 5 s) or the 10-minute clock expires → 3 s → `match_end {result:'failed'}`.
- **Respawn:** 5 s after death at a spawn point; `deaths` counted.
- **After `match_end`:** results are held for 15 s (or until every client sends `lobby_return`), then the room returns to `lobby` status for another round.

### 3.6 Lobbies

- Room codes: 5 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- Room statuses (WS): `lobby` → `countdown` (3 s) → `live` → `ended` → `lobby`.
- Host = first player; host can start (min 1 player for solo testing). Max 4 players.
- Quick-join: first `lobby`-status room with free slots, else create one.
- Disconnect: remove from roster; if host leaves, promote the next player; if the room empties during `live`, finalize the match as `aborted`.

---

## 4. WebSocket protocol

**Endpoint:** `ws://<host>/ws` (same port as HTTP). Text frames, UTF-8 JSON.
**Envelope:** `{ "t": "<type>", ...fields }` — `t` is the discriminator; hot-path arrays use short keys.
**Validation:** `maxPayload` 8 KB; every inbound message passes a hand-written type guard from `shared/protocol.ts`; unknown types get an `error` and count toward a strike (3 strikes → close 4002). Token bucket: 150 msgs/s per socket (state at 20 Hz + fire at ≤ 12 Hz + pings is ≈ 35/s).
**Heartbeat:** server `ws.ping()` every 15 s; sockets that miss 2 pings are terminated.
**Close codes:** 1000 normal, 4001 server shutting down, 4002 protocol violation, 4003 room full / not found.

### 4.1 Client → Server

| `t` | Fields | Notes |
|---|---|---|
| `hello` | `username: string` | First message. 2–16 chars `[A-Za-z0-9_-]`. Loads/creates the `players` row. |
| `lobby_create` | `map?: string` | Creates a room; sender is host. |
| `lobby_join` | `code: string` | Room code, case-insensitive. |
| `lobby_quickjoin` | — | Join any open room or create. |
| `lobby_leave` | — | |
| `lobby_start` | — | Host only; starts the 3 s countdown. |
| `lobby_ready` | `ready: boolean` | Roster display only. |
| `lobby_list` | — | Requests `lobby_list` reply. |
| `state` | `n: number, p:[x,y,z], yaw, pitch, f: number` | 20 Hz. `f` = flag bits: 1 crouch, 2 sprint, 4 ADS, 8 flashlight, 16 reloading. |
| `fire` | `id: number, o:[x,y,z], d:[x,y,z]` | Per shot; `id` monotonic per client. |
| `reload` | — | Starts reload if ammo < mag and reserve > 0. |
| `interact` | — | `E` pressed: attempt to secure the hostage. |
| `lobby_return` | — | Leave the results screen → back to lobby. |
| `ping` | `ts: number` | Client time; reply `pong` for RTT + clock offset. |

### 4.2 Server → Client

| `t` | Fields | Notes |
|---|---|---|
| `welcome` | `pid: number, username, stats: PlayerStats, cfg: {tick, snap, maxPlayers}, serverTime` | After `hello`. |
| `error` | `code: string, message: string` | e.g. `BAD_USERNAME`, `ROOM_NOT_FOUND`, `ROOM_FULL`, `NOT_HOST`, `RATE_LIMIT`. |
| `lobby_state` | `code, hostId, status: 'lobby'\|'countdown'\|'live'\|'ended', map, countdown: number, players: [{id, username, ready, kills, deaths}]` | Sent on every roster/status change. |
| `lobby_list` | `lobbies: [{code, map, status, players, maxPlayers, hostName}]` | |
| `match_start` | `matchId, map, seed, players: [{id, username, pos, yaw}], enemies: [{id, pos, yaw}], hostage: {pos, yaw}, serverTime` | Full initial state; client builds the level and entities from this. |
| `snapshot` | `n: number, ts: number, ps: number[][], es: number[][], h: number[], me: {...}` | 20 Hz, see below. |
| `shot` | `by: number, id: number, o, d, hit: {k:'none'\|'world'\|'enemy', p?:[x,y,z], eid?:number}, kill: boolean` | Operator weapon fire, validated. |
| `enemy_shot` | `eid: number, o, d, hit: number\|null` | Hostile fire; `hit` = player id that was hit. |
| `damage` | `target: number, from: number\|null, amount, hp, dir?:[x,y,z]` | To the victim for hurt flash/direction; also in snapshots for others. |
| `kill` | `killer: number, victim: number, victimKind: 'enemy'\|'player', headshot: boolean` | Kill feed + counters. |
| `player_event` | `id: number, ev: 'down'\|'respawn'\|'joined'\|'left', pos?:[x,y,z]` | |
| `hostage` | `state: 'held'\|'securing'\|'rescued', progress: number, by: number\|null` | On change (also included in snapshots). |
| `match_end` | `matchId, result: 'success'\|'failed', winnerName, duration, standings: [{username, kills, deaths, shotsFired, shotsHit, accuracy, rescuedHostage}], totals: {...}` | Drives the results overlay; values come from the DB write. |
| `correct` | `p:[x,y,z], yaw` | Server rejected a position; client corrects. |
| `pong` | `ts: number, serverTime: number` | |

**Snapshot layout** (short keys, positional arrays to keep frames small):

```jsonc
{
  "t": "snapshot",
  "n": 1234,                       // server snapshot sequence
  "ts": 1735550000123,             // server time (ms)
  "ps": [[id, x, y, z, yaw, pitch, flags, hp], ...],          // operators (incl. self)
  "es": [[id, x, y, z, yaw, state, hp], ...],                 // hostiles; state 0 idle 1 patrol 2 alert 3 chase 4 attack 5 dead
  "h":  [state, progress, by, x, y, z],                       // hostage
  "me": { "hp": 100, "ammo": 27, "reserve": 90, "reload": 0 } // per-recipient tail; reload = seconds remaining (0 = none)
}
```

A typical snapshot with 4 players + 8 enemies is ≈ 700 bytes → ≈ 14 KB/s per client at 20 Hz. Fine.

**Client prediction boundary:** the local player renders its own position immediately (no server round-trip) and reconciles ammo/hp/reload from `me`; everything else is interpolated from snapshots.

---

## 5. SQLite schema & REST API

### 5.1 Schema (`server/db/schema.ts`, applied at boot via `PRAGMA user_version` migrations)

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS players (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  username         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  kills            INTEGER NOT NULL DEFAULT 0,
  deaths           INTEGER NOT NULL DEFAULT 0,
  shots_fired      INTEGER NOT NULL DEFAULT 0,
  shots_hit        INTEGER NOT NULL DEFAULT 0,
  matches_played   INTEGER NOT NULL DEFAULT 0,
  wins             INTEGER NOT NULL DEFAULT 0,
  hostages_rescued INTEGER NOT NULL DEFAULT 0,
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS matches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code   TEXT    NOT NULL,
  map_name    TEXT    NOT NULL,
  status      TEXT    NOT NULL CHECK (status IN ('live','ended','aborted')),
  started_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ended_at    TEXT,
  winner_name TEXT
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id        INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id       INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kills           INTEGER NOT NULL DEFAULT 0,
  deaths          INTEGER NOT NULL DEFAULT 0,
  accuracy        REAL    NOT NULL DEFAULT 0,     -- shots_hit / shots_fired, 0..1
  rescued_hostage INTEGER NOT NULL DEFAULT 0 CHECK (rescued_hostage IN (0,1)),
  PRIMARY KEY (match_id, player_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_status_started ON matches(status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_room           ON matches(room_code);
CREATE INDEX IF NOT EXISTS idx_mp_player             ON match_players(player_id);
CREATE INDEX IF NOT EXISTS idx_players_kills         ON players(kills DESC);
```

**Write strategy**
- Match start: one transaction → `INSERT matches(status='live')` + `INSERT match_players` rows (0s).
- During play: on each kill/death, `UPDATE match_players SET kills/deaths` (single prepared statement, WAL, sub-millisecond).
- Match end: one transaction → `UPDATE match_players SET accuracy, rescued_hostage`; `UPDATE players SET kills += …, deaths += …, shots_fired += …, shots_hit += …, matches_played += 1, wins += (won ? 1 : 0), hostages_rescued += …, updated_at = now`; `UPDATE matches SET status='ended', ended_at=now, winner_name=?`.
- Abort (all players left / server restart): `status='aborted'`, `ended_at=now`; partial stats are **not** rolled into `players`.
- Boot recovery: `UPDATE matches SET status='aborted', ended_at=now WHERE status='live'`.
- "Won" for a player = match result success **and** the player is the MVP (`winner_name`); co-op team result is shown separately in the results overlay.

`server/db/repo.ts` exposes prepared statements (`getOrCreatePlayer`, `startMatch`, `addKill`, `addDeath`, `finalizeMatch`, `abortMatch`, `leaderboard`, `recentMatches`, `playerByUsername`) — the only place that touches SQL.

### 5.2 REST API (`server/rest/routes.ts`)

All responses JSON, `Cache-Control: no-store`. Errors: `{ "error": { "code": "NOT_FOUND", "message": "..." } }` with proper HTTP status. Field names are snake_case to match the DB.

**`GET /api/health`** → `200`
```json
{ "status": "ok", "db": "ok", "uptime": 123.4, "version": "0.1.0",
  "players_online": 2, "lobbies": 1, "matches_live": 1, "time": "2026-12-30T07:42:13.123Z" }
```
(`db:"ok"` is the result of `SELECT 1`; `503` with `status:"degraded"` if it fails.)

**`GET /api/lobbies`** → `200`
```json
{ "lobbies": [ { "room_code": "K7Q2M", "map_name": "compound_v1", "status": "lobby",
                 "player_count": 2, "max_players": 4, "host_name": "Viper" } ] }
```

**`GET /api/leaderboard?limit=20&sort=kills`** — `sort ∈ kills | wins | accuracy | rescues | kd`; `limit` 1–100 (default 20); `min_matches` optional (default 1).
```json
{ "sort": "kills", "leaderboard": [
  { "rank": 1, "username": "Viper", "kills": 14, "deaths": 2, "kd": 7.0,
    "shots_fired": 210, "shots_hit": 63, "accuracy": 0.3, "matches_played": 3,
    "wins": 2, "hostages_rescued": 1 } ] }
```

**`GET /api/matches?limit=20&status=ended`** — newest first; `status` optional filter.
```json
{ "matches": [ { "id": 7, "room_code": "K7Q2M", "map_name": "compound_v1", "status": "ended",
                 "started_at": "…", "ended_at": "…", "winner_name": "Viper",
                 "players": [ { "username": "Viper", "kills": 5, "deaths": 1, "accuracy": 0.42, "rescued_hostage": 1 },
                              { "username": "Ghost", "kills": 3, "deaths": 2, "accuracy": 0.31, "rescued_hostage": 0 } ] } ] }
```

**`GET /api/players/:username`** → `200` / `404`
```json
{ "player": { "id": 3, "username": "Viper", "kills": 14, "deaths": 2, "shots_fired": 210, "shots_hit": 63,
              "accuracy": 0.3, "matches_played": 3, "wins": 2, "hostages_rescued": 1, "updated_at": "…" },
  "recent_matches": [ { "id": 7, "map_name": "compound_v1", "status": "ended", "started_at": "…", "ended_at": "…",
                        "winner_name": "Viper", "kills": 5, "deaths": 1, "accuracy": 0.42, "rescued_hostage": 1 } ] }
```

Static files: in production the same Express app serves `dist/client` with SPA fallback to `index.html` (non-`/api` routes only).

---

## 6. Client application structure

### 6.1 State machine (`core/app.ts`)

```
BOOT ──(ws open, hello/welcome)──▶ LOBBY ──(match_start)──▶ MATCH(countdown→live→ended)
                                   ▲                            │
                                   └────(lobby_return)──── RESULTS ◀──(match_end)
```

- **LOBBY:** DOM lobby screen over a dim background (a slow camera drift through the level with the bodycam pass active — makes the menu feel like a paused bodycam feed). REST: leaderboard refresh every 10 s; lobby list from `lobby_list` on open and every 3 s.
- **MATCH:** canvas has pointer lock; HUD visible; lobby hidden. On `match_start`, build/reuse the level (map cached), create local player at assigned spawn, remote operators for other ids, enemies, hostage.
- **RESULTS:** pointer lock released; stats overlay with `match_end` payload + the player's DB profile fetched from `/api/players/:username` (shows updated career totals).

### 6.2 Input (`core/input.ts`)

`W A S D` move · `Shift` sprint (hold) · `C`/`Ctrl` crouch (toggle) · mouse look (PointerLock, sensitivity setting, ADS scale) · LMB fire (hold = auto) · RMB ADS (hold) · `R` reload · `F` flashlight · `E` secure hostage · `Tab` scoreboard · `Esc` releases pointer lock → pause overlay ("click to resume", no gameplay pause in multiplayer) · `M` mute.

### 6.3 Net client & interpolation

- `NetClient`: connect → `hello` → `welcome`; auto-reconnect with backoff (1 s, 2 s, 4 s… max 10 s) and state reset to LOBBY; typed `send<T>(msg)`; event emitter keyed by `t`.
- `RemoteWorld`: keeps the last ~12 snapshots per entity with server timestamps; renders at `serverTimeEstimate − 100 ms` (2 snapshots of buffer) with linear position lerp and shortest-arc yaw/pitch lerp; snaps if the gap > 300 ms or distance > 4 m. `serverTimeEstimate` from `ping`/`pong` (min-RTT offset).
- Clock: the HUD REC timestamp uses local wall time (it is a camera clock, not a server clock).

### 6.4 HUD (`ui/hud.ts`) — DOM/CSS overlay, monospace, minimal

- **Top-right:** `● REC` (red, 1 Hz blink) · live ISO timestamp `2026-12-30T07:42:13Z` (updates each second) · `AXON-SIM // CAM 04`.
- **Bottom-right:** ammo `30 / 90`; turns amber ≤ 10, red at 0; `RELOADING` bar during reload.
- **Bottom-left:** thin health bar + number; stance icon text (`STAND`/`CROUCH`); flashlight indicator.
- **Top-left:** objective `▸ LOCATE & SECURE HOSTAGE` (switches to `HOSTAGE SECURED` / `MISSION FAILED`), room code + operator count, mission clock.
- **Center:** tiny 4-dot crosshair (hidden in ADS, where the red dot takes over), hit marker, `[E] SECURE HOSTAGE` prompt with progress ring, damage direction arc.
- **Top-center/right under REC:** kill feed (last 4), `PING 23 ms` in small dim text.
- Low-health: red pulse edge (also `uHurt` in the shader).

### 6.5 Lobby (`ui/lobby.ts`)

Dark tactical panel layout: left column — callsign input, `CREATE ROOM`, code input + `JOIN`, `QUICK JOIN`, connection status; middle — current room roster with ready state, host marker, `DEPLOY` button (host) / `READY` (guest), map name; right — live **Leaderboard** table (rank, callsign, K/D, accuracy, wins, rescues) from `GET /api/leaderboard` and recent matches from `GET /api/matches`. `DEPLOY` = `lobby_start`.

### 6.6 Debug hooks for verification

`?debug=1` shows a net-stats overlay (ping, snapshots/s, bytes/s, last 5 message types) and exposes `window.__breachcam` (`{ app, net, player, teleport(x,z), killNearestEnemy() }`) for automated checks. Never enabled by default.

---

## 7. Step 03 — Vertical Slice checklist (the gate)

**Goal:** prove the full loop end-to-end with the least code that is still the real architecture: 2 browser clients in one room, seeing each other and the same enemies, shooting, rescuing, and every result landing in SQLite. Everything in this list is in scope for Step 03; everything in §8 is explicitly out.

### 7.1 Build & boot
- [ ] Single `package.json`; `npm install` clean; `npm run typecheck` passes.
- [ ] `npm run dev` starts server (`:3000`) + Vite (`:5173`); `GET /api/health` → `{status:"ok", db:"ok"}`.
- [ ] Server creates `data/breachcam.db` with the three tables on first boot; second boot does not re-run migrations.
- [ ] Production path works: `npm run build && npm start` serves the game from `:3000` alone.

### 7.2 Lobby
- [ ] Lobby screen: callsign → `hello` → `welcome`; the `players` row is created and `GET /api/players/:username` returns it.
- [ ] Client A: `CREATE ROOM` → 5-char code shown. Client B: `JOIN` with the code → both see the same roster (`lobby_state`).
- [ ] `QUICK JOIN` from a third client lands in the same room; a 5th client gets `ROOM_FULL`.
- [ ] Leaderboard panel renders `GET /api/leaderboard` (empty-state text when no rows).
- [ ] Host presses `DEPLOY` → 3 s countdown → `match_start` on both clients.

### 7.3 World & controls
- [ ] Level built from `shared/map.ts`: corridor + at least 2 rooms + supply room with crates/shelves; tile/concrete/plaster/wood textures; doorframes; dim fixtures.
- [ ] WASD + mouse look (PointerLock), sprint, crouch, collision against walls.
- [ ] Bodycam pass (barrel + vignette + grain + CA) and head-bob active; HUD shows `REC ●`, timestamp, `AXON-SIM // CAM 04`, ammo, health, objective.
- [ ] Flashlight `F` toggles a shadow-casting SpotLight; practical fixtures flicker.
- [ ] Rifle model renders in the viewmodel pass with a glowing red dot; recoil kick and muzzle flash on fire; ADS on RMB; reload animation on `R`.

### 7.4 Multiplayer sync (2 clients)
- [ ] Each client sees the other operator's avatar (with nameplate and their own flashlight beam) and both see it move within ~150 ms of the real movement.
- [ ] Yaw/pitch/stance/ADS/flashlight flags replicate (avatar orientation and beam direction follow).
- [ ] A shot fired in A produces a muzzle flash + shot audio in B at A's position, and a bullet-hole decal at the same world point.
- [ ] Opening a second window changes nothing for the first (no shared globals except the server).

### 7.5 Combat & AI
- [ ] ≥ 3 hostile AI present, patrolling; they react to players and fire back; player health drops; death → respawn after 5 s, `deaths` counted.
- [ ] Server hitscan: shooting an enemy (head/torso/legs) reduces its hp in both clients simultaneously; death animation + kill feed entry on both.
- [ ] Ammo is server-authoritative: both clients show the shooter's ammo decreasing; reload refills; firing with an empty mag does nothing.
- [ ] Movement validation: a client that sends out-of-bounds or teleport positions receives `correct` and is pulled back.

### 7.6 Hostage, match end, DB
- [ ] `E` near the hostage → `securing` (1.5 s) → `rescued` on both clients; objective text updates.
- [ ] `match_end` → results overlay on both clients with identical standings; the rescuer is flagged.
- [ ] DB after the match: `matches` row `ended` with `ended_at` and `winner_name`; two `match_players` rows with kills/deaths/accuracy/`rescued_hostage`; `players` rows with incremented kills, deaths, shots, `matches_played`, `wins`, `hostages_rescued`.
- [ ] `GET /api/leaderboard` reflects the new totals; `GET /api/matches` lists the match with its players; `GET /api/players/:username` shows the career row.
- [ ] `lobby_return` puts both clients back in the lobby and a second match can start (new `matches` row).

### 7.7 Automated gate (`npm run test:slice`)
A headless Node script (uses `ws` + the built server on an ephemeral port with a temp DB via `BREACHCAM_DB`):
- [ ] Boots the server, connects two scripted clients, runs create → join → start → state stream → fires at a known enemy position → `interact` at the hostage → `match_end`.
- [ ] Asserts: both clients received the same snapshot sequence, the `shot` hit result, the `kill`, and the `match_end` standings; REST `/api/matches`, `/api/leaderboard`, `/api/players/:username` match the expected rows; direct `node:sqlite` read of the temp DB confirms the row counts.
- [ ] Exits non-zero on any failure. This is the "DB writes immediately" proof that does not depend on a browser.

### 7.8 Manual two-window acceptance script
1. Open two browser windows on `http://localhost:5173` (one normal, one incognito or a different profile so each has its own callsign).
2. `Viper` creates a room; `Ghost` joins with the code. Both rosters show 2 operators.
3. `Viper` DEPLOYS. Both spawn in the corridor. Each can see the other's flashlight beam sweeping.
4. Walk past each other; crouch in one window and confirm the avatar crouches in the other.
5. `Viper` shoots an enemy; `Ghost` sees the flash, hears the shot, sees the enemy drop, and the kill feed shows `Viper ▸ HOSTILE`.
6. `Ghost` gets shot; health bar drops in Ghost's HUD; after death, both see the down state and the respawn.
7. `Ghost` presses `E` at the hostage. Both HUDs show `HOSTAGE SECURED`, then the results overlay with identical tables.
8. `curl localhost:3000/api/leaderboard` and `/api/matches` show the match and both players.

**Step 03 is done when 7.1–7.8 all pass.**

---

## 8. Risks, mitigations & explicitly deferred items

**Risks**

| Risk | Mitigation |
|---|---|
| `node:sqlite` is experimental in Node 24 (warning on stderr) | Wrap in `server/db/index.ts`; if `import('node:sqlite')` throws (Node < 22.5), fall back to `better-sqlite3` behind the same `repo.ts` interface. |
| Three.js recompiles shaders when light counts change → hitches | Fixed-size light pools, created once (§2.1). |
| Half-float render target + mipmaps unsupported on weak GPUs | Feature-detect; fall back to `UnsignedByteType` RT without GPU auto-exposure. |
| Pointer lock unavailable (headless / automated) | `?debug=1` automation hooks; smoke test is pure Node and does not need a browser. |
| Client-trusted aim allows aimbots | Accepted for a co-op game with friends; server still enforces rate, ammo, origin, and occlusion. Rate-limit and strike system limit abuse. |
| JSON at 20 Hz scaling | Fine to ~10 players; if needed, switch hot arrays to binary frames (protocol types already isolate this). |
| Single process = single point of failure | Accepted; rooms live in memory. DB writes are incremental so a crash keeps kills/deaths; boot recovery marks stale `live` matches `aborted`. |
| Shared map drift between collision and visuals | Both sides import the same `shared/map.ts`; props register their colliders there. |
| Vite 8 / TS 7 (native tsc) toolchain quirks | Vite/tsx do transpilation; `tsc` only type-checks and emits the server. If TS 7 misbehaves, pin `typescript@~5.9` — nothing else changes. |

**Deferred past Step 03 (do not build yet):** bloom + GPU auto-exposure, collimated red dot, dust motes, decals/casings polish, enemy ragdolls, doors that open, jumping/vaulting, difficulty settings, sound occlusion, replays, auth/accounts (callsign-only identity for now), TLS, horizontal scaling, touch/gamepad input.

**Open decisions for you (defaults chosen, easy to change before Step 03):**
1. `matches.winner_name` = MVP callsign on success, `"HOSTILES"` on failure (D4). Alternative: team name / `NULL`.
2. Hostage secure = press `E`, 1.5 s server-side secure time, rescuer must stay in range. Alternative: hold `E`, or instant.
3. Max 4 operators per room; solo play allowed (1 player starts a match).
4. Match length cap 10 minutes; respawn after 5 s; failure only when all operators are down at once.
