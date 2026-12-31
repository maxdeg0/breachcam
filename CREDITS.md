# BREACHCAM — Third-party asset credits

All third-party assets live under `public/assets/` and are fetched by `scripts/fetch-assets.mjs`.
The game code itself (procedural geometry, shaders, audio synthesis) is original to this project.

## Audio (`public/assets/audio/`)

### Music, ambience and sound effects — original

Every music, ambience and sound-effect file is an original work generated for this project by `scripts/make_audio.py`
(NumPy / SciPy synthesis, encoded to MP3 with FFmpeg). No third-party samples, loops or recordings are used.

| Files | Content |
|---|---|
| `music_menu.mp3`, `music_combat.mp3`, `music_combat_intense.mp3` | tense menu/lobby theme, calm exploration combat bed, and dynamic intense firefight layer (original NumPy/SciPy procedural seamless loops via `scripts/make_audio.py` and `scripts/make_combat_intense.py`) |
| `amb_safehouse.mp3`, `amb_warehouse.mp3`, `amb_compound.mp3` | looping map ambiences |
| `rifle_1.mp3` … `rifle_3.mp3`, `rifle_enemy.mp3` | gunshots |
| `magout.mp3`, `magin.mp3`, `bolt.mp3` | reload stages |
| `step_<wood\|concrete\|metal\|gravel>_1.mp3`, `…_2.mp3` | footsteps per surface |

Interface ticks, hit / headshot / kill / damage / death feedback, dry-fire and empty-magazine sounds and the mission
stingers are synthesized at run time in the browser (`src/audio/audio.ts`, Web Audio). The convolution reverb impulse
responses are generated procedurally (`src/audio/reverb.ts`); no impulse-response recordings are used.

### Radio voice — Microsoft Edge neural TTS (synthetic speech)

`radio_*.mp3` are synthetic speech generated with Microsoft Edge's online text-to-speech service (voice
`en-US-GuyNeural`, rate +8 %) through the open-source [edge-tts](https://github.com/rany2/edge-tts) client, then
band-pass filtered and mixed with radio noise by `scripts/make_audio.py`. They are not recordings of a real person.
The voice is Microsoft's; this project claims no separate licence for the generated audio — refer to Microsoft's
service terms for the TTS service and to the edge-tts project for its own licence. Subtitle text: `src/audio/radio.json`.

## Fonts

The interface fonts are self-hosted in `public/assets/fonts/` (WOFF2). All four families are licensed under the
**SIL Open Font License, Version 1.1** (<https://openfontlicense.org/>); the licence text ships next to each family
as `OFL-<Family>.txt`, and the copyright notices are reproduced below.

| Files | Family | Copyright | Used for |
|---|---|---|---|
| `BebasNeue-Regular.woff2` | Bebas Neue | Copyright © 2010 by Dharma Type (Ryoichi Tsunekawa) | display headings |
| `BarlowCondensed-SemiBold.woff2`, `BarlowCondensed-Bold.woff2` | Barlow Condensed | Copyright © 2017 The Barlow Project Authors (Jeremy Tribby) | navigation, buttons, HUD |
| `Barlow-Regular.woff2`, `Barlow-Medium.woff2` | Barlow | Copyright © 2017 The Barlow Project Authors (Jeremy Tribby) | body copy |
| `IBMPlexMono-Regular.woff2` | IBM Plex Mono | Copyright © 2017 IBM Corp. with Reserved Font Name "Plex" | tactical labels |

## Poly Haven — CC0 1.0 (public domain)

License: <https://polyhaven.com/license> (CC0). 1k variants, downloaded from `https://api.polyhaven.com/files/<slug>`.

### PBR texture sets (`public/assets/textures/<slug>/`)

| Slug | Title | Author(s) | Used for |
|---|---|---|---|
| `dirty_tiles` | Dirty Tiles | Matterfield, Jenelle van Heerden | corridor / bathroom tile |
| `grey_plaster_02` | Grey Plaster 02 | Rob Tuytel | walls and ceilings |
| `concrete_floor_01` | Concrete Floor 01 | Rob Tuytel | warehouse and utility floors |
| `container_side` | Container Side | Dimitrios Savva | corrugated warehouse metal |
| `black_painted_planks` | Black Painted Planks | Dimitrios Savva | doors, frames, crates, floors |
| `metal_plate` | Metal Plate | Rob Tuytel | industrial metal |

### HDRI (`public/assets/hdri/`)

| Slug | Title | Author(s) |
|---|---|---|
| `abandoned_tiled_room` | Abandoned Tiled Room | Sergej Majboroda |

### 3D models (`public/assets/models/<slug>/`, 1k glTF)

| Slug | Title | Author(s) |
|---|---|---|
| `ArmChair_01` | Arm Chair 01 | Kirill Sannikov |
| `Barrel_01` | Barrel_01 | Jorge Camacho |
| `cardboard_box_01` | Cardboard Box 01 | Rahul Chaudhary |
| `ammo_box` | Ammo Box | DanKit |
| `Shelf_01` | Shelf 01 | Gabriel Radić |
| `caged_hanging_light` | Caged Hanging Light | Ulan Cabanilla |

## Three.js examples — Soldier.glb

- File: `public/assets/models/Soldier.glb`
- Source: <https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb> (three.js examples, `examples/models/gltf/Soldier.glb`)
- Origin: an Adobe Mixamo character ("Vanguard", materials `VanguardBodyMat` / `Vanguard_VisorMat`), as distributed with the three.js examples. The file carries no embedded licence text; Mixamo characters are free to use in projects under Adobe's Mixamo terms, but this is **not** a CC0 asset.

## Poly Pizza — CC-BY 3.0

License: <https://creativecommons.org/licenses/by/3.0/>. These two models are used in modified form: materials are
replaced at runtime (dark anodized gunmetal, matte jacket / glove / skin), the flip-up iron sights are hidden, a
holographic sight is added, and the arms are re-posed.

- **"Scar-H"** by **Kristian M** — <https://poly.pizza/m/9A4jh0k82NZ>
  - File: `public/assets/models/scar_h.glb` (source: `https://static.poly.pizza/80634683-67f8-40f2-ad86-0db9fcf5f0f4.glb`)
- **"Rigged Fps Arms"** by **J-Toastie** — <https://poly.pizza/m/XdHWM8uSAO>
  - File: `public/assets/models/fps_arms.glb` (source: `https://static.poly.pizza/39b81775-34e9-4894-ba1c-4870f71880c5.glb`)

## Tripo 3D — AI-generated PBR models

Generated with the [Tripo 3D](https://www.tripo3d.ai) OpenAPI by `scripts/generate-tripo-assets.mjs` (model version
`v3.0-20250812`, PBR + detailed textures). Embedded textures are downscaled to 1024 px by
`scripts/optimize-tripo-glbs.py`. Task IDs, prompts and credit spend are recorded in `workflow/tripo_spend.json`.
All files live in `public/assets/models/tripo/`.

### Characters (text-to-model, then rigged as bipeds)

| File | Role in game |
|---|---|
| `enemy_tactical.glb` | hostile soldiers |
| `operator_swat.glb` | friendly SWAT operators |
| `hostage_civilian.glb` | the hostage |

### Props (text-to-model)

| File | Used for |
|---|---|
| `shipping_container.glb` | hero shipping containers in the warehouse |
| `metal_warehouse_shelf.glb` | steel storage racks |
| `wooden_pallet.glb` | pallet stacks |
| `cardboard_box_stack.glb` | carton stacks |
| `wooden_ammo_crate.glb` | military supply crates |
| `oil_drum_barrel.glb` | oil drums |
| `forklift.glb` | forklift |
| `pallet_jack.glb` | pallet jack |
| `concrete_barrier.glb` | concrete barrier |
| `plastic_tote_crates.glb` | plastic tote bins |
| `generator_unit.glb` | generator |
| `work_table_clutter.glb` | workbench |
| `sandbag_wall.glb` | sandbag barricade |
| `tactical_sofa.glb` | living-room sofa |
| `office_desk_monitor.glb` | desks with monitor |
| `military_pickup.glb` | compound military pickup trucks |
| `armored_suv.glb` | compound armored tactical SUVs |
| `water_tower.glb` | compound skyline water tower |
| `industrial_lathe.glb` | warehouse industrial lathe |
| `apartment_kitchen.glb` | safehouse kitchen counter & cabinets |
| `bedroom_set.glb` | safehouse upstairs bedroom set |

### Compound Environment Textures & Props — Poly Haven (CC0 1.0)

- Textures (CC0): `worn_brick_wall`, `precast_concrete_wall`, `worn_asphalt`, `gravel_ground_01`, `rusty_corrugated_iron`, `old_wood_floor` — https://polyhaven.com/
- Models (CC0): `old_tyre`, `trashbag`, `utility_box_01`, `propane_tank`, `shrub_sorrel_01`, `barrel_03` — https://polyhaven.com/

## Software

- [three.js](https://threejs.org/) (MIT), [Express](https://expressjs.com/) (MIT), [ws](https://github.com/websockets/ws) (MIT).
