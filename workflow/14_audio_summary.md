# Step 14 — Audio: music, ambience, sound design, radio, settings

Worktree: `/workspace/breachcam_audio` (nothing committed). Nothing outside the worktree was modified.

## What was built

**Assets** — the 36 prepared MP3s are in `public/assets/audio/` (`radio.json` is also bundled as `src/audio/radio.json` for subtitles; `test:slice` fails if the copies differ). The generator is `scripts/make_audio.py` (paths made relative to the repo; `edge-tts` is looked up on `PATH`).

**Engine** (`src/audio/audio.ts`, rewritten, class `GameAudio` kept):
- Menu music starts on the first pointerdown / touchend / click / keydown anywhere. Unlock listeners stay installed and retry on every gesture; a silent buffer is started inside the gesture; the context is suspended while the tab is hidden and resumed when it returns.
- `setScene(mapId | 'menu')` crossfades loops: menu theme ↔ combat theme + the map ambience. Loops are trimmed of MP3 padding so they are seamless.
- Gunshots: `rifle_1..3` / `rifle_enemy` through a per-map convolution reverb with procedural impulse responses (`src/audio/reverb.ts`): tight apartment, long ringing warehouse (flutter echo + metallic modes), open outdoor (slap-back echoes). Remote shots get pan, distance roll-off, air absorption, speed-of-sound delay and relatively more reverb.
- Footsteps use the surface under the feet (`surfaceAt` in `shared/audio/scenes.ts`: highest box top at the feet; material name → wood / concrete / metal / gravel; an optional `surface` field on a box overrides the material). Remote operators step at reduced volume.
- Reload stages, dry fire, empty magazine, hit / headshot / kill, damage, death, mission stingers, UI hover / click (throttled) are synthesized; every sample-backed sound has a procedural fallback when a file fails.
- Radio: one transmission at a time (`shared/audio/radioQueue.ts`), queue of 3, duplicates dropped, urgent / terminal lines replace, music ducked to 0.3, subtitle with `role="status"`.
- Master chain ends in a compressor. 36-voice cap with per-category limits and voice stealing; nodes are disconnected on `ended`. Decoding uses the callback form of `decodeAudioData`.
- Old methods (`resume`, `setMuted`, `muted`, `setListener`, `shot`, `enemyShot`, `step`, `click`) still work.

**UI** — lobby header: `AUDIO ON/OFF`, `SETTINGS`, `CREDITS`. Settings dialog and pause overlay both have Music and SFX sliders plus mute (persisted in `localStorage` under `breachcam.audio.v1`). Credits dialog is keyboard accessible (focus trap, Escape, focus restored). Touch controls gained a `MENU` button that opens the pause overlay.

**Credits** — `CREDITS.md` and the in-game dialog credit the original synthesized audio, the Edge neural TTS voice (`en-US-GuyNeural` via edge-tts, no licence claimed), and state that no fonts are bundled (system monospace stack).

## Public API for the next steps

```ts
audio.setScene(mapId | 'menu');            // game.ts already calls this on countdown / match / lobby
audio.setMap(map);                         // call again when the map changes
audio.setSurfaceHint('gravel');            // for open ground without floor boxes
audio.missionStart({ mapId, mode });       // mode 'tdm' | 'coop' picks its own line
audio.radio(key, { priority? });           // keys in src/audio/radio.json
audio.objective(key); audio.stopRadio();
audio.stinger('success' | 'failed');
audio.hit(kill, headshot); audio.damage(); audio.death();
audio.dryFire(); audio.emptyMag(); audio.reload('magout' | 'magin' | 'bolt');
audio.step(sprint, x?, z?, quiet?, y?);
audio.setVolumes({ music?, sfx?, muted? }); audio.getVolumes();
registerScene(profile)                     // shared/audio/scenes.ts, for a map with its own profile
audio.debug()                              // state, loops, RMS levels, voices, radio, loaded / failed
```

Radio lines already wired in `game.ts`: mission start, first contact, area clear, hostage nearby, hostage secured, 2 min and 1 min left, mission complete / failed. `compound_v1` uses the apartment profile with the warehouse reverb inside the warehouse wing.

## Verification

- `npm run typecheck`, `npm run build`, `npm run test:slice` pass. `test:slice` gained 15 checks: manifest vs shipped files, radio.json copies, credits coverage, no bundled fonts, radio queue behaviour, surface lookup (including upper floors), scene profiles.
- `python3 scripts/verify-audio.py` (server on :3141, temporary DB, cleaned up afterwards): **Chromium — all checks pass**: no context before the first click; running after it; menu music audible (music bus RMS ≈ 0.11); combat music + ambience crossfade in a match; mission-start radio with ducking and subtitle; radio queue / replace; gunshots and footsteps produce output; mute works.
- **WebKit — playback not verified here.** This machine's Playwright WebKit build has no audio sink (no GStreamer audio plugins; a bare `new AudioContext().resume()` fails with "Failed to start the audio device", and `decodeAudioData` never calls back). In WebKit the script confirms: no page errors, unlock runs inside the gesture, settings / credits dialogs and focus handling work, scene switching works. Actual playback in WebKit / Safari / iOS still needs a real device or a machine with an audio device.

## Not checked

- Mix levels and sound character were tuned by measurement only; nobody has listened to the result.
- Pause-menu sliders, the touch `MENU` button, remote footsteps and the feedback sounds were not exercised in a browser.
