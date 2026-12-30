![BREACHCAM warehouse firefight](docs/hero.jpg)

# BREACHCAM

A real-time cooperative bodycam FPS that runs in your browser. Join a teammate, clear a dim compound and a haze-filled warehouse, and rescue the hostage.

**Built step by step with MiniMax-M4.** This project and its accompanying video are **sponsored by MiniMax**.

## ▶ Play online

**[Play BREACHCAM now](https://tourist-formation-sentence-tested.trycloudflare.com)** on desktop or mobile (landscape mode is recommended on phones).

The game assigns a callsign and connects automatically when the page loads. Click **PLAY NOW** to join a match immediately, or use **CREATE ROOM** and share the room code with other players.

This is a temporary Cloudflare quick-tunnel link and may change if the host restarts. You can always run the game locally using the instructions below.

## Features

- **Bodycam look:** Three.js WebGL rendering, wide-angle lens distortion, film grain, flashlight shadows, PBR materials, haze, and a neutral green-gray color grade.
- **Tactical co-op:** join a room by code, fight hostile AI soldiers, and secure the hostage with up to four operators.
- **Multiplayer WebSocket server:** one Node.js/Express process serves the client, REST API, and WebSocket connection; the server validates shooting and broadcasts match state.
- **SQLite stats and leaderboard:** persistent kills, deaths, accuracy, wins, rescues, and match history.
- **Tripo 3D assets:** 18 generated PBR models, including rigged enemy soldiers, a SWAT operator, a civilian hostage, and warehouse props.
- **Desktop and touch controls:** mouse and keyboard on desktop; virtual joystick, drag-to-look, fire, reload, and other touch controls on mobile.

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
```

The slice test runs an end-to-end two-client match: lobby, synchronized movement, combat, hostage rescue, and database persistence.

### Project layout

```text
src/       Browser client: rendering, input, game logic, audio, HUD
server/    Express API, WebSocket sessions, simulation, SQLite
shared/    Shared map, collision, and network protocol
public/    Optimized textures, HDRI, and GLB models
scripts/   Tests, asset fetching, Tripo generation, and optimization
workflow/  MiniMax-M4 prompts, summaries, and run metrics
recordings/ Terminal recordings of the MiniMax-M4 sessions
```

## The 12-step MiniMax-M4 workflow

Each stage followed the same loop: give MiniMax-M4 a prompt, let it implement and test the change, review the game, and feed visual feedback into the next prompt.

| Step | What MiniMax-M4 did | Prompt |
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

The Tripo assets used **615 credits** in total. Optimization reduced the 18 models from **246.6 MB to 12.6 MB**; see [workflow/tripo_spend.json](workflow/tripo_spend.json). Playing the game requires no API keys. Generating new assets is optional and reads credentials from environment variables.

## Try MiniMax

- [MiniMax Agent](https://agent.minimax.io/)
- [MiniMax API pricing](https://platform.minimax.io/docs/pricing/overview)
- [MiniMax M-Plan](https://www.minimax.io/m-plan)
- [MiniMax-M4 on GitHub](https://github.com/MiniMax-AI/MiniMax-M4)

## Credits and licenses

See **[CREDITS.md](CREDITS.md)** for full attribution: CC0 assets from Poly Haven, the SCAR-H and rigged FPS arms under CC-BY 3.0, the Three.js Soldier model, and models generated with Tripo 3D.

#MiniMax #MiniMaxM4
