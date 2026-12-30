// Wall notices: eight weathered paper posters drawn into one atlas at boot (seeded). The map's `poster`
// decor entries are quads that sample a cell of the atlas; dress.ts merges them into a single mesh.
import * as THREE from 'three';
import type { PosterArt } from '../../shared/map';
import { mulberry32 } from '../../shared/math';

const COLS = 4;
const ROWS = 2;
const CW = 256;
const CH = 512;
const ORDER: PosterArt[] = ['restricted', 'notice', 'speed', 'nosmoking', 'hardhat', 'gate', 'keepclear', 'curfew'];

/** UV rectangle of a poster (u0, v0, u1, v1) with v = 1 at the top of the atlas. */
export function posterUV(art: PosterArt): [number, number, number, number] {
  const i = ORDER.indexOf(art);
  const cx = i % COLS;
  const cy = Math.floor(i / COLS);
  return [cx / COLS, 1 - (cy + 1) / ROWS, (cx + 1) / COLS, 1 - cy / ROWS];
}

const SANS = 'Arial, Helvetica, sans-serif';

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, weight = 800, spacing = 0): void {
  ctx.font = `${weight} ${size}px ${SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!spacing) {
    ctx.fillText(s, x, y);
    return;
  }
  // manual letter spacing (not every browser supports ctx.letterSpacing)
  const widths = [...s].map((ch) => ctx.measureText(ch).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0) - spacing;
  let px = x - total / 2;
  ctx.textAlign = 'left';
  [...s].forEach((ch, i) => {
    ctx.fillText(ch, px, y);
    px += widths[i]!;
  });
  ctx.textAlign = 'center';
}

/** Lines of small print, drawn as grey bars. */
function smallPrint(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, lines: number, r: () => number): void {
  ctx.fillStyle = 'rgba(30,30,30,0.55)';
  for (let i = 0; i < lines; i++) ctx.fillRect(x, y + i * 13, w * (0.55 + r() * 0.45), 5);
}

function triangle(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.58);
  ctx.lineTo(cx + s * 0.62, cy + s * 0.46);
  ctx.lineTo(cx - s * 0.62, cy + s * 0.46);
  ctx.closePath();
  ctx.fill();
}

const ART: Record<PosterArt, (ctx: CanvasRenderingContext2D, r: () => number) => void> = {
  restricted(ctx, r) {
    ctx.fillStyle = '#d9d4c4';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#a3231c';
    ctx.fillRect(14, 14, CW - 28, 96);
    text(ctx, 'RESTRICTED', CW / 2, 46, 40, '#efe9da', 900, 2);
    text(ctx, 'AREA', CW / 2, 86, 30, '#efe9da', 900, 6);
    triangle(ctx, CW / 2, 214, 120, '#1c1c1c');
    triangle(ctx, CW / 2, 218, 92, '#d9b21c');
    text(ctx, '!', CW / 2, 222, 74, '#1c1c1c', 900);
    text(ctx, 'AUTHORIZED', CW / 2, 318, 30, '#1c1c1c', 900, 1);
    text(ctx, 'PERSONNEL ONLY', CW / 2, 356, 24, '#1c1c1c', 900, 1);
    smallPrint(ctx, 40, 396, CW - 80, 5, r);
    ctx.fillStyle = '#a3231c';
    ctx.fillRect(14, CH - 34, CW - 28, 12);
  },
  notice(ctx, r) {
    ctx.fillStyle = '#d6d2c6';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#16181a';
    ctx.fillRect(0, 0, CW, 84);
    text(ctx, 'NOTICE', CW / 2, 44, 54, '#e2ded0', 900, 5);
    text(ctx, 'ALL VISITORS', CW / 2, 140, 30, '#16181a', 900);
    text(ctx, 'REPORT TO', CW / 2, 178, 30, '#16181a', 900);
    text(ctx, 'GATE 2', CW / 2, 232, 62, '#8e1f1a', 900, 3);
    smallPrint(ctx, 34, 286, CW - 68, 9, r);
    ctx.strokeStyle = '#16181a';
    ctx.lineWidth = 3;
    ctx.strokeRect(12, 100, CW - 24, CH - 116);
    text(ctx, 'BY ORDER', CW / 2, 452, 20, '#16181a', 800, 3);
  },
  speed(ctx) {
    ctx.fillStyle = '#d8d5c9';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#a3231c';
    ctx.beginPath();
    ctx.arc(CW / 2, 196, 108, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e6e2d6';
    ctx.beginPath();
    ctx.arc(CW / 2, 196, 84, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, '10', CW / 2, 202, 108, '#16181a', 900);
    text(ctx, 'SPEED', CW / 2, 352, 38, '#16181a', 900, 4);
    text(ctx, 'LIMIT', CW / 2, 396, 38, '#16181a', 900, 4);
    ctx.fillStyle = '#16181a';
    ctx.fillRect(40, 440, CW - 80, 6);
  },
  nosmoking(ctx) {
    ctx.fillStyle = '#d9d5c8';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#16181a';
    ctx.fillRect(62, 180, 110, 16); // cigarette
    ctx.fillStyle = '#b5472a';
    ctx.fillRect(172, 180, 22, 16);
    ctx.strokeStyle = '#a3231c';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(CW / 2, 188, 100, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(CW / 2 - 70, 118);
    ctx.lineTo(CW / 2 + 70, 258);
    ctx.stroke();
    text(ctx, 'NO', CW / 2, 350, 60, '#a3231c', 900);
    text(ctx, 'SMOKING', CW / 2, 414, 46, '#a3231c', 900, 2);
    ctx.fillStyle = '#a3231c';
    ctx.fillRect(14, 14, CW - 28, 10);
    ctx.fillRect(14, CH - 24, CW - 28, 10);
  },
  hardhat(ctx) {
    ctx.fillStyle = '#d4d2c8';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#1f4f8a';
    ctx.beginPath();
    ctx.arc(CW / 2, 196, 106, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8e5da';
    ctx.beginPath();
    ctx.arc(CW / 2, 206, 62, Math.PI, 0); // helmet dome
    ctx.fill();
    ctx.fillRect(CW / 2 - 76, 204, 152, 14); // brim
    ctx.fillRect(CW / 2 - 6, 146, 12, 60); // ridge
    text(ctx, 'HARD HAT', CW / 2, 356, 40, '#16181a', 900, 2);
    text(ctx, 'AREA', CW / 2, 404, 40, '#16181a', 900, 4);
    ctx.fillStyle = '#1f4f8a';
    ctx.fillRect(14, 14, CW - 28, 10);
    ctx.fillRect(14, CH - 24, CW - 28, 10);
  },
  gate(ctx, r) {
    ctx.fillStyle = '#cfcbbe';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#16181a';
    ctx.fillRect(14, 14, CW - 28, 150);
    text(ctx, 'GATE 2', CW / 2, 92, 76, '#e2ded0', 900, 3);
    text(ctx, 'ALL VEHICLES', CW / 2, 218, 32, '#16181a', 900, 1);
    text(ctx, 'STOP', CW / 2, 290, 92, '#a3231c', 900, 4);
    ctx.fillStyle = '#16181a';
    ctx.fillRect(30, 350, CW - 60, 4);
    text(ctx, 'CHECKPOINT', CW / 2, 386, 28, '#16181a', 900, 3);
    smallPrint(ctx, 46, 420, CW - 92, 4, r);
  },
  keepclear(ctx) {
    ctx.fillStyle = '#c9a21e';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#16181a';
    for (let i = -2; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 64, 70);
      ctx.lineTo(i * 64 + 32, 70);
      ctx.lineTo(i * 64 + 100, 0);
      ctx.lineTo(i * 64 + 68, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(i * 64, CH);
      ctx.lineTo(i * 64 + 32, CH);
      ctx.lineTo(i * 64 + 100, CH - 70);
      ctx.lineTo(i * 64 + 68, CH - 70);
      ctx.fill();
    }
    text(ctx, 'KEEP', CW / 2, 208, 88, '#16181a', 900, 4);
    text(ctx, 'CLEAR', CW / 2, 312, 80, '#16181a', 900, 2);
  },
  curfew(ctx, r) {
    ctx.fillStyle = '#d2cec2';
    ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = '#8e1f1a';
    ctx.fillRect(0, 0, CW, 120);
    text(ctx, 'CURFEW', CW / 2, 62, 62, '#e6e1d2', 900, 5);
    text(ctx, '2200', CW / 2, 196, 82, '#16181a', 900, 3);
    text(ctx, '—', CW / 2, 262, 44, '#16181a', 900);
    text(ctx, '0500', CW / 2, 326, 82, '#16181a', 900, 3);
    text(ctx, 'LIGHTS OUT', CW / 2, 404, 30, '#16181a', 900, 3);
    smallPrint(ctx, 50, 440, CW - 100, 3, r);
  },
};

/** Age a poster: grime gradient, foxing specks, a torn corner and a strip of tape. */
function weather(ctx: CanvasRenderingContext2D, r: () => number): void {
  const g = ctx.createLinearGradient(0, 0, 0, CH);
  g.addColorStop(0, 'rgba(60,50,30,0.05)');
  g.addColorStop(0.7, 'rgba(60,50,30,0.16)');
  g.addColorStop(1, 'rgba(40,32,20,0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CW, CH);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? '30,24,14' : '120,100,70'},${(0.05 + r() * 0.16).toFixed(3)})`;
    const s = 1 + r() * 3;
    ctx.fillRect(r() * CW, r() * CH, s, s * (0.6 + r()));
  }
  for (let i = 0; i < 3; i++) {
    const x = r() * CW;
    const y = r() * CH;
    const rad = 30 + r() * 60;
    const sg = ctx.createRadialGradient(x, y, 0, x, y, rad);
    sg.addColorStop(0, 'rgba(70,56,34,0.2)');
    sg.addColorStop(1, 'rgba(70,56,34,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // torn corners
  ctx.globalCompositeOperation = 'destination-out';
  const tear = (pts: [number, number][]): void => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
  };
  const c1 = 18 + r() * 30;
  tear([[0, 0], [c1, 0], [c1 * 0.6, c1 * 0.35], [c1 * 0.75, c1 * 0.7], [c1 * 0.3, c1 * 0.6], [0, c1]]);
  const c2 = 24 + r() * 40;
  tear([[CW, CH], [CW - c2, CH], [CW - c2 * 0.7, CH - c2 * 0.4], [CW - c2 * 0.9, CH - c2 * 0.8], [CW - c2 * 0.3, CH - c2 * 0.7], [CW, CH - c2]]);
  if (r() < 0.6) {
    const y = 120 + r() * 260;
    tear([[0, y], [CW, y + 6], [CW, y + 10], [0, y + 3]]);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgba(190,180,150,0.55)'; // tape
  ctx.fillRect(CW / 2 - 30, -2, 60, 20);
}

export function posterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = CW * COLS;
  c.height = CH * ROWS;
  const ctx = c.getContext('2d')!;
  ORDER.forEach((art, i) => {
    const r = mulberry32(900 + i * 17);
    ctx.save();
    ctx.translate((i % COLS) * CW, Math.floor(i / COLS) * CH);
    ctx.beginPath();
    ctx.rect(0, 0, CW, CH);
    ctx.clip();
    ART[art](ctx, r);
    weather(ctx, r);
    ctx.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
