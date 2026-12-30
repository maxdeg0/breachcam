I just took screenshots of the first playable build in headless Chrome and compared them against gritty bodycam FPS footage. The biggest visual gap right now is the first-person weapon viewmodel (src/render/rifle.ts) and firing FX (src/render/fx.ts).

What looks wrong in the screenshot:
- The rifle reads as flat, light-gray untextured LEGO blocks instead of a real dark matte tactical carbine.
- There are NO hands or arms holding the rifle. Real chest-mounted bodycam footage has a dark tactical jacket sleeve and gloved left hand reaching from the bottom-left to grip the handguard, with the rifle angled diagonally from the bottom-right.
- The optic is a thick solid-gray square block with an oversized bright cartoon red circle painted in the middle, instead of a slim hollow rectangular holographic sight (EOTech-style) with clear glass and a tiny crisp red reticle.
- Firing needs a sharper, punchier muzzle flash that momentarily lights up the rifle and nearby walls.

Please overhaul src/render/rifle.ts (and muzzle flash/smoke in src/render/fx.ts if needed):
1. **Detailed dark matte tactical carbine**: Build it with dark anodized gunmetal, charcoal polymer, and subtle canvas-generated metallic/roughness bump textures (no flat gray boxes). Include a proper upper/lower receiver, picatinny top rail with individual rail notches, ventilated M-LOK handguard, fluted dark barrel with muzzle brake/flash hider, side-mounted tactical flashlight module + PEQ laser box, curved ribbed magazine, angled foregrip, pistol grip, dust cover, charging handle, and adjustable tactical buttstock.
2. **First-person tactical arms & gloves**: Add a dark matte fabric tactical jacket sleeve (with subtle folds/cuff) extending from bottom-left to a gloved left hand gripping the handguard/foregrip, plus a gloved right hand on the pistol grip. Pose the rifle slightly canted/angled diagonally from bottom-right like authentic bodycam footage, and keep ADS alignment clean when holding right-click.
3. **Slim hollow rectangular holographic sight**: Replace the chunky gray optic with a thin dark-anodized hollow rectangular hood (EOTech-style), transparent subtly tinted lens glass, and a small, crisp, realistic red holo dot/reticle that sits cleanly inside the window.
4. **Punchier muzzle flash & barrel smoke**: Make firing spawn a bright multi-fin incandescent muzzle flash + brief dynamic warm flash light illuminating the gun and corridor + subtle translucent smoke wisp.

Keep all existing public APIs/exports compatible with src/game/game.ts, and verify with `npm run typecheck && npm run build && npm run test:slice`.