![BREACHCAM warehouse firefight](docs/hero.jpg)

# BREACHCAM

A real-time tactical bodycam FPS that runs in your browser — with a 3-level solo campaign, Team Deathmatch & Co-op Hostage Rescue multiplayer, AI operator bots, spatial audio, and an AAA tactical menu & HUD.

**Built step by step with MiniMax-M4.** This project and its accompanying video are **sponsored by MiniMax**.

## ▶ Play online

**[Play BREACHCAM now](https://technical-equipment-intention-immediately.trycloudflare.com)** on desktop or mobile (landscape mode is recommended on phones).

The game assigns a callsign and connects automatically when the page loads. Click **MULTIPLAYER** for Quick Match, open rooms, and one-tap `?room=CODE` invite links (with AI operator bots that backfill empty slots), or click **PLAY MISSIONS** for the 3-level solo campaign.

This is a temporary Cloudflare quick-tunnel link and may change if the host restarts. You can always run the game locally using the instructions below.

## Features

- **3 full tactical maps + Original Slice:** **Safehouse** (two-story brick raid house), **Warehouse** (industrial interior with catwalks and haze), and **Compound** (gravel yard with armored SUVs, military pickups, water tower, watchtower, and perimeter walls) — all with real multi-level physics and PBR materials.
- **3-level Solo Campaign:** sequential objectives (clear hostiles → secure hostage → escort to extraction), mission timer, health pickups, S/A/B/C rank & XP/level persistence in SQLite, and smarter patrolling/cover/sound-investigating enemy AI.
- **Multiplayer + AI Bots + Invite Links:** Team Deathmatch (first to 20) and Co-op Hostage Rescue with Quick Match, live players-online counter, open room browser, one-tap `?room=CODE` shareable invite links (with join-in-progress), overhead callsigns, live scoreboard, kill feed, and server-driven `[BOT]` operators that automatically backfill open slots and yield to humans.
- **AAA Tactical UI & Bodycam HUD:** full-screen live 3D operator main menu backdrop, Operator Card with career stats & XP bar, self-hosted OFL typography (Bebas Neue, Barlow Condensed, Barlow, IBM Plex Mono), top compass with objective markers, hit/kill markers, directional damage arc, radio subtitle bar, and responsive mobile portrait & landscape layouts.
- **Full Tactical Soundscape:** synthesized & spatialized WebAudio gunshots, reloads, footsteps, hit/kill confirmations, hostage radio comms, map ambient beds, and menu music, with persistent volume/mute settings.
- **Bodycam look & Tripo 3D assets:** Three.js WebGL2 rendering, wide-angle lens distortion, film grain, flashlight shadows, PBR textures, and 24 optimized Tripo 3D models (operators, hostiles, hostage, vehicles, water tower, industrial & interior props).
- **Desktop and touch controls:** mouse and keyboard on desktop; virtual joystick, drag-to-look, fire, reload, crouch, light, and rescue touch controls on mobile.

## Controls

| Action | Desktop | Mobile |
|---|---|---|
| Move | W A S D | Left virtual joystick |
| Look / aim | Mouse (click to capture), right click to aim | Drag on the right side, AIM button |
| Sprint | Shift | Double-tap joystick and hold, or push fully forward |
| Fire | Left click | FIRE |
| Reload | R | RELOAD |
| Crouch / flashlight | C / F | CROUCH / LIGHT |
| Secure hostage | E | RESCUE |
| Scoreboard | Tab | SCORES |

## Run locally

Requirements: Node.js 22.12 or newer.

```bash
git clone https://github.com/maxdeg0/breachcam.git
cd breachcam
npm ci
npm run build
npm start
```

Open **http://localhost:3001**. The SQLite database is created automatically at `data/breachcam.db`.

For development with hot reload:

```bash
npm run dev
```

Set `PORT` to change the server port or `BREACHCAM_DB` to use a different database file.

### Checks

```bash
npm run typecheck
npm run build
npm run test:slice
npm run test:maps
npm run test:missions
npm run test:multiplayer
```

- `test:slice`: end-to-end two-client match, combat, hostage rescue, font/asset checks, and DB persistence.
- `test:maps`: multi-level physics, colliders, nav graphs, and vehicle grounding across all maps.
- `test:missions`: 3-level campaign objectives, ranks, XP persistence, and AI behavior.
- `test:multiplayer`: Quick Match, room browser, invite links, TDM/Co-op bot backfill, and rematch flow.

### Project layout

```text
src/       Browser client: rendering, input, game logic, audio, AAA menu & HUD
server/    Express API, WebSocket sessions, authoritative simulation, bot AI, SQLite
shared/    Shared maps, collision, physics, menu shots, and network protocol
public/    Optimized textures, HDRI, GLB models, map stills, audio, and OFL fonts
scripts/   Tests, UI verification, asset fetching, Tripo generation, and hosting
workflow/  MiniMax-M4 prompts, summaries, and run metrics
recordings/ Terminal recordings of the MiniMax-M4 sessions
```

## The 18-step MiniMax-M4 workflow

Each stage followed the same loop: give MiniMax-M4 a prompt, let it implement and test the change, visually inspect and playtest the result, and feed feedback into the next prompt.

| Step | What MiniMax-M4 did | Prompt / Summary |
|---|---|---|
| 01 | Defined the game design brief | [01_prompt.md](workflow/01_prompt.md) |
| 02 | Planned the client, server, and shared architecture (same session as step 01) | [Plan summary](workflow/02_plan_summary.md), [architecture](ARCHITECTURE_PLAN.md) |
| 03 | Built the first playable 3D game, multiplayer server, and SQLite stats | [03_build_prompt.md](workflow/03_build_prompt.md) |
| 04 | Fixed a TypeScript error in the effects module | [04_debug_prompt.md](workflow/04_debug_prompt.md) |
| 05 | Refined the tactical rifle, gloved hands, and holographic sight | [05_refine_rifle_prompt.md](workflow/05_refine_rifle_prompt.md) |
| 06 | Added gritty textures, architectural detail, flashlight, and bodycam lens | [06_refine_env_lens_prompt.md](workflow/06_refine_env_lens_prompt.md) |
| 07 | Integrated CC0 PBR textures, HDRI lighting, models, and real-time shadows | [07_cc0_pbr_models_prompt.md](workflow/07_cc0_pbr_models_prompt.md) |
| 08 | Polished materials, hostage pose, bloom, motion blur, and bodycam HUD | [08_axon_lens_polish_prompt.md](workflow/08_axon_lens_polish_prompt.md) |
| 09 | Replaced the procedural view model with a SCAR-H and rigged FPS arms | [09_real_rifle_arms_prompt.md](workflow/09_real_rifle_arms_prompt.md) |
| 10 | Fixed excessive blur and the damage indicator; tuned color grade and warehouse haze | [10_grade_blur_hud_warehouse_prompt.md](workflow/10_grade_blur_hud_warehouse_prompt.md) |
| 11 | Generated and evaluated a two-asset Tripo 3D pilot | [11_tripo_pilot_prompt.md](workflow/11_tripo_pilot_prompt.md) |
| 12 | Generated, optimized, and placed the remaining Tripo characters and props | [12_tripo_full_batch_prompt.md](workflow/12_tripo_full_batch_prompt.md) |
| 13 | Built 3 full multi-level maps (Safehouse, Warehouse, Compound) with shared physics | [13_maps_summary.md](workflow/13_maps_summary.md) |
| 14 | Built the WebAudio tactical soundscape, radio comms, ambient beds, and menu music | [14_audio_summary.md](workflow/14_audio_summary.md) |
| 15 | Upgraded Compound & interiors with 6 new Tripo hero props and Poly Haven PBR materials | [15_environment_summary.md](workflow/15_environment_summary.md) |
| 16 | Built the 3-level solo campaign, sequential objectives, XP/rank DB, and smarter enemy AI | [16_missions_summary.md](workflow/16_missions_summary.md) |
| 17 | Added prominent multiplayer browser, Quick Match, invite links, TDM/Co-op, and AI bots | [17_multiplayer_summary.md](workflow/17_multiplayer_summary.md) |
| 18 | Redesigned all menus & HUD (live 3D operator backdrop, OFL fonts, compass, mobile UX) | [18_ui_summary.md](workflow/18_ui_summary.md) |

The Tripo assets used **795 credits** in total across 24 models (615 credits in Steps 11–12 + 180 credits in Step 15); see [workflow/tripo_spend.json](workflow/tripo_spend.json) and [workflow/tripo_spend_maps.json](workflow/tripo_spend_maps.json). Playing the game requires no API keys. Generating new assets is optional and reads credentials from environment variables.

## Try MiniMax

- [MiniMax Agent](https://agent.minimax.io/)
- [MiniMax API pricing](https://platform.minimax.io/docs/pricing/overview)
- [MiniMax M-Plan](https://www.minimax.io/m-plan)
- [MiniMax-M4 on GitHub](https://github.com/MiniMax-AI/MiniMax-M4)

## Credits and licenses

See **[CREDITS.md](CREDITS.md)** for full attribution: CC0 assets from Poly Haven, the SCAR-H and rigged FPS arms under CC-BY 3.0, the Three.js Soldier model, self-hosted SIL OFL 1.1 fonts, and models generated with Tripo 3D.

#MiniMax #MiniMaxM4
