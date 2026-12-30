// Ground decals: faded road paint, tyre tracks, cracks, oil, puddles, manhole covers and dirt, all drawn
// into one alpha atlas at boot (seeded, so every client sees the same yard). The map's `decal` decor
// entries are quads that sample a sprite of this atlas; dress.ts merges them into three lit meshes
// (matt paint / stains, wet puddles, metal covers).
import * as THREE from 'three';
import type { DecalSprite } from '../../shared/map';
import { mulberry32 } from '../../shared/math';

/** Which of the three decal materials a sprite is drawn with. */
export type DecalGroup = 'matt' | 'wet' | 'metal';

interface SpriteDef {
  x: number;
  y: number;
  w: number;
  h: number;
  group: DecalGroup;
}

const S = 1024;
const def = (x: number, y: number, w: number, h: number, group: DecalGroup): SpriteDef => ({ x, y, w, h, group });

/** Sprite rectangles (pixels in the 1024 x 1024 atlas, origin top-left). */
export const DECAL_SPRITES: Record<DecalSprite, SpriteDef> = {
  dash: def(0, 0, 64, 256, 'matt'),
  edge: def(64, 0, 64, 256, 'matt'),
  bay: def(128, 0, 64, 256, 'matt'),
  arrow: def(192, 0, 128, 256, 'matt'),
  stop: def(320, 0, 256, 128, 'matt'),
  crossing: def(576, 0, 256, 256, 'matt'),
  hatch: def(832, 0, 256, 256, 'matt'),
  tracks: def(0, 256, 512, 128, 'matt'),
  crack1: def(512, 256, 256, 128, 'matt'),
  crack2: def(768, 256, 256, 128, 'matt'),
  manhole: def(0, 384, 128, 128, 'metal'),
  drain: def(128, 384, 128, 128, 'metal'),
  oil1: def(0, 512, 256, 256, 'matt'),
  oil2: def(256, 512, 256, 256, 'matt'),
  puddle1: def(512, 512, 256, 256, 'wet'),
  puddle2: def(768, 512, 256, 256, 'wet'),
  dirt1: def(0, 768, 256, 256, 'matt'),
  dirt2: def(256, 768, 256, 256, 'matt'),
};

/** UV rectangle of a sprite (u0, v0, u1, v1) with v = 1 at the top of the atlas. */
export function decalUV(sprite: DecalSprite): [number, number, number, number] {
  const d = DECAL_SPRITES[sprite];
  return [d.x / S, 1 - (d.y + d.h) / S, (d.x + d.w) / S, 1 - d.y / S];
}

export function decalGroup(sprite: DecalSprite): DecalGroup {
  return DECAL_SPRITES[sprite].group;
}

/** Irregular closed blob (radius varies around the circle), as a canvas path. */
function blob(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, r2: (a: number) => number): void {
  ctx.beginPath();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const rr = r * r2(a);
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

const wobble = (r: () => number, n: number, amp: number): ((a: number) => number) => {
  const ph = Array.from({ length: n }, () => r() * Math.PI * 2);
  const am = Array.from({ length: n }, (_, i) => (amp * (0.4 + r() * 0.6)) / (i + 1));
  return (a) => 1 + am.reduce((s, m, i) => s + m * Math.sin(a * (i + 2) + ph[i]!), 0);
};

/** Knock holes in whatever has been painted so far (in the current clip): worn paint, scuffed stains. */
function wear(ctx: CanvasRenderingContext2D, w: number, h: number, r: () => number, specks: number, patches: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < specks; i++) {
    ctx.globalAlpha = 0.25 + r() * 0.6;
    const s = 1 + r() * r() * 7;
    ctx.fillRect(r() * w, r() * h, s, s * (0.5 + r()));
  }
  for (let i = 0; i < patches; i++) {
    const x = r() * w;
    const y = r() * h;
    const rad = 8 + r() * Math.min(w, h) * 0.22;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(0,0,0,0.75)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  ctx.restore();
}

/** Soft-edged dark stain with a harder core and satellite drops. */
function stain(ctx: CanvasRenderingContext2D, r: () => number, core: string, rim: string, drops: number): void {
  const cx = 128;
  const cy = 128;
  const shape = wobble(r, 5, 0.34);
  const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, 112);
  g.addColorStop(0, core);
  g.addColorStop(0.55, rim);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  blob(ctx, cx, cy, 104, shape);
  ctx.fill();
  for (let i = 0; i < drops; i++) {
    const a = r() * Math.PI * 2;
    const d = 70 + r() * 44;
    const rad = 2 + r() * 7;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function decalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  const r = mulberry32(4711);
  const at = (name: DecalSprite, draw: (w: number, h: number) => void): void => {
    const d = DECAL_SPRITES[name];
    ctx.save();
    ctx.beginPath();
    ctx.rect(d.x, d.y, d.w, d.h);
    ctx.clip();
    ctx.translate(d.x, d.y);
    draw(d.w, d.h);
    ctx.restore();
  };
  const PAINT = '#cfcbb8';
  const YELLOW = '#c59a1e';

  // ---- road paint: slightly ragged edges, then worn through
  const stripe = (name: DecalSprite, color: string, inset: number): void => {
    at(name, (w, h) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.82;
      ctx.beginPath();
      ctx.moveTo(inset, 3);
      for (let y = 3; y <= h - 3; y += 12) ctx.lineTo(inset + (r() - 0.5) * 3, y);
      for (let y = h - 3; y >= 3; y -= 12) ctx.lineTo(w - inset + (r() - 0.5) * 3, y);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      wear(ctx, w, h, r, 520, 7);
    });
  };
  stripe('dash', PAINT, 6);
  stripe('edge', PAINT, 10);
  stripe('bay', PAINT, 8);
  at('arrow', (w, h) => {
    ctx.fillStyle = PAINT;
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    ctx.moveTo(w / 2, 8);
    ctx.lineTo(w - 14, 104);
    ctx.lineTo(w / 2 + 20, 104);
    ctx.lineTo(w / 2 + 20, h - 8);
    ctx.lineTo(w / 2 - 20, h - 8);
    ctx.lineTo(w / 2 - 20, 104);
    ctx.lineTo(14, 104);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    wear(ctx, w, h, r, 420, 6);
  });
  at('stop', (w, h) => {
    ctx.fillStyle = PAINT;
    ctx.globalAlpha = 0.84;
    ctx.font = '900 112px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.translate(w / 2, h / 2 + 4);
    ctx.scale(1, 1.02);
    ctx.fillText('STOP', 0, 0);
    ctx.restore();
    ctx.globalAlpha = 1;
    wear(ctx, w, h, r, 700, 9);
  });
  at('crossing', (w, h) => {
    ctx.fillStyle = PAINT;
    ctx.globalAlpha = 0.8;
    for (let i = 0; i < 4; i++) ctx.fillRect(14 + i * 62, 6, 38, h - 12);
    ctx.globalAlpha = 1;
    wear(ctx, w, h, r, 1500, 16);
  });
  at('hatch', (w, h) => {
    ctx.strokeStyle = YELLOW;
    ctx.lineWidth = 9;
    ctx.globalAlpha = 0.8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.lineWidth = 7;
    ctx.save();
    ctx.beginPath();
    ctx.rect(14, 14, w - 28, h - 28);
    ctx.clip();
    for (let k = -w; k < w; k += 46) {
      ctx.beginPath();
      ctx.moveTo(k, h);
      ctx.lineTo(k + h, 0);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    wear(ctx, w, h, r, 1300, 14);
  });

  // ---- tyre tracks: two treaded bands that fade in and out
  at('tracks', (w, h) => {
    for (const cy of [h * 0.24, h * 0.76]) {
      for (let x = 0; x < w; x += 5) {
        const fade = Math.sin((x / w) * Math.PI) * (0.55 + 0.45 * Math.sin(x * 0.045 + cy));
        ctx.fillStyle = `rgba(8,8,9,${(0.34 * Math.max(0, fade)).toFixed(3)})`;
        ctx.fillRect(x, cy - 13 + Math.sin(x * 0.012) * 3, 4, 26);
        ctx.fillStyle = `rgba(0,0,0,${(0.3 * Math.max(0, fade)).toFixed(3)})`;
        for (let k = -1; k <= 1; k++) {
          ctx.fillRect(x, cy + k * 8 - 1 + Math.sin(x * 0.012) * 3, 2, 3); // tread blocks
        }
      }
    }
    wear(ctx, w, h, r, 500, 10);
  });

  // ---- cracks: random-walk dark lines with a few branches
  const crack = (name: DecalSprite, seed: number): void => {
    at(name, (w, h) => {
      const rr = mulberry32(seed);
      const walk = (x: number, y: number, ang: number, len: number, width: number): void => {
        for (let i = 0; i < len; i++) {
          ang += (rr() - 0.5) * 0.9;
          x += Math.cos(ang) * 4;
          y += Math.sin(ang) * 4;
          if (x < 4 || y < 4 || x > w - 4 || y > h - 4) break;
          ctx.fillStyle = 'rgba(0,0,0,0.16)';
          ctx.fillRect(x - width - 1, y - width - 1, width * 2 + 3, width * 2 + 3);
          ctx.fillStyle = 'rgba(4,4,5,0.85)';
          ctx.fillRect(x - width / 2, y - width / 2, width, width);
          if (rr() < 0.035 && width > 1) walk(x, y, ang + (rr() < 0.5 ? 1 : -1) * (0.5 + rr() * 0.7), len * 0.45, 1);
        }
      };
      walk(8, h * (0.3 + rr() * 0.4), (rr() - 0.5) * 0.5, w / 4, 2.2);
      walk(w * 0.45, 10 + rr() * 20, 1.1 + rr() * 0.6, h / 5, 1.6);
    });
  };
  crack('crack1', 21);
  crack('crack2', 22);

  // ---- metal covers
  at('manhole', (w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = 'rgba(6,6,7,0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, 62, 0, Math.PI * 2); // cut line in the asphalt
    ctx.fill();
    ctx.fillStyle = '#34363a';
    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a4d52';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 50, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#232528';
    for (let iy = -3; iy <= 3; iy++) {
      for (let ix = -3; ix <= 3; ix++) {
        const x = cx + ix * 13;
        const y = cy + iy * 13;
        if (Math.hypot(x - cx, y - cy) < 44) ctx.fillRect(x - 4.5, y - 4.5, 9, 9);
      }
    }
    ctx.fillStyle = '#060607';
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(cx + sx * 38, cy, 4, 0, Math.PI * 2); // pick holes
      ctx.fill();
    }
    wear(ctx, w, h, r, 260, 3);
  });
  at('drain', (w, h) => {
    ctx.fillStyle = 'rgba(6,6,7,0.92)';
    ctx.fillRect(6, 22, w - 12, h - 44);
    ctx.fillStyle = '#3a3c40';
    ctx.fillRect(12, 28, w - 24, h - 56);
    ctx.fillStyle = '#070708';
    for (let x = 20; x < w - 22; x += 14) ctx.fillRect(x, 34, 8, h - 68);
    ctx.fillRect(12, h / 2 - 3, w - 24, 6);
    wear(ctx, w, h, r, 200, 3);
  });

  // ---- oil, puddles, dirt
  at('oil1', () => {
    stain(ctx, r, 'rgba(5,5,6,0.82)', 'rgba(10,9,8,0.5)', 9);
    ctx.globalCompositeOperation = 'source-atop';
    const g = ctx.createRadialGradient(96, 96, 4, 96, 96, 70); // faint rainbow sheen on the wet centre
    g.addColorStop(0, 'rgba(60,90,120,0.22)');
    g.addColorStop(0.5, 'rgba(90,70,110,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    ctx.globalCompositeOperation = 'source-over';
  });
  at('oil2', () => {
    stain(ctx, r, 'rgba(6,6,7,0.78)', 'rgba(14,11,8,0.45)', 14);
  });
  const puddle = (name: DecalSprite, seed: number): void => {
    at(name, () => {
      const rr = mulberry32(seed);
      const shape = wobble(rr, 6, 0.3);
      ctx.fillStyle = 'rgba(14,18,24,0.34)'; // damp rim
      blob(ctx, 128, 128, 118, shape);
      ctx.fill();
      ctx.fillStyle = 'rgba(9,13,19,0.8)'; // standing water
      blob(ctx, 128, 128, 98, shape);
      ctx.fill();
      ctx.fillStyle = 'rgba(40,52,68,0.22)'; // sky caught in the middle
      blob(ctx, 120, 118, 60, shape);
      ctx.fill();
    });
  };
  puddle('puddle1', 31);
  puddle('puddle2', 32);
  const dirt = (name: DecalSprite, seed: number): void => {
    at(name, () => {
      const rr = mulberry32(seed);
      stain(ctx, rr, 'rgba(58,46,32,0.6)', 'rgba(48,38,27,0.36)', 0);
      for (let i = 0; i < 380; i++) {
        const a = rr() * Math.PI * 2;
        const d = Math.sqrt(rr()) * 104;
        const s = 1 + rr() * 3.5;
        ctx.fillStyle = rr() < 0.5 ? 'rgba(96,84,66,0.5)' : 'rgba(28,22,15,0.45)';
        ctx.fillRect(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, s, s);
      }
    });
  };
  dirt('dirt1', 41);
  dirt('dirt2', 42);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
