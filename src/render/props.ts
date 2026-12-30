// Procedural set dressing: appliances, furniture and vehicles. Each prop is built inside its
// collision box (so what you see is what you bump into) and emitted as plain geometry per material.
import * as THREE from 'three';
import type { PropDef } from '../../shared/map';
import { boxGeo, cylGeo, cylXGeo } from './geo';

type Add = (key: string, g: THREE.BufferGeometry) => void;

const NEW_KINDS = new Set(['fridge', 'stove', 'tub', 'washer', 'safe', 'serverrack', 'tv', 'floorlamp', 'plant', 'locker', 'bunk', 'dumpster', 'tires', 'acunit', 'cone', 'tank', 'floodlight', 'sedan', 'pickup', 'van', 'truck', 'suv', 'milpickup', 'armoredsuv']);

export function isNewPropKind(kind: string): boolean {
  return NEW_KINDS.has(kind);
}

/** Stand-in material key for the new kinds before any model replaces them (never used: they are always procedural). */
export function newPropGeos(p: PropDef, add: Add): void {
  const rot = ((p.rot ?? 0) % 4) * (Math.PI / 2);
  const odd = (p.rot ?? 0) % 2 === 1;
  const W = odd ? p.d : p.w; // local width (x), front faces +z before the quarter turn
  const D = odd ? p.w : p.d; // local depth (z)
  const H = p.h;
  const y0 = p.y0 ?? 0;
  const place = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    if (rot) g.rotateY(rot);
    g.translate(p.x, y0, p.z);
    return g;
  };
  const box = (key: string, sx: number, sy: number, sz: number, lx: number, ly: number, lz: number, shearZ = 0): void => {
    if (sx <= 0 || sy <= 0 || sz <= 0) return;
    add(key, place(boxGeo(key, sx, sy, sz, lx, ly, lz, 0, 0, 0, shearZ)));
  };
  const cyl = (key: string, r: number, h: number, lx: number, ly: number, lz: number, seg = 14, rTop = r): void => {
    add(key, place(cylGeo(key, r, h, lx, ly, lz, seg, rTop)));
  };
  const wheel = (r: number, width: number, lx: number, lz: number): void => {
    add('rubber', place(cylXGeo('rubber', r, width, lx, r, lz, 16)));
    add('chrome', place(cylXGeo('chrome', r * 0.55, width + 0.02, lx, r, lz, 10)));
  };
  const paint = `paint:${(p.color ?? 0x3a4046).toString(16)}`;
  const f = D / 2; // front face

  switch (p.kind) {
    case 'fridge': {
      box('appliance', W, H, D * 0.9, 0, H / 2, -D * 0.05);
      box('black', W * 0.96, 0.012, 0.02, 0, H * 0.62, f - 0.095);
      for (const y of [H * 0.7, H * 0.5]) box('chrome', 0.03, H * 0.12, 0.04, W * 0.38, y, f - 0.07);
      break;
    }
    case 'stove': {
      box('appliance', W, H - 0.03, D, 0, (H - 0.03) / 2, 0);
      box('black', W, 0.03, D, 0, H - 0.015, 0);
      for (const [bx, bz] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]] as const) cyl('black', 0.09, 0.012, bx, H + 0.004, bz, 12);
      box('black', W * 0.7, H * 0.36, 0.02, 0, H * 0.38, f);
      box('chrome', W * 0.6, 0.025, 0.04, 0, H * 0.62, f + 0.02);
      break;
    }
    case 'tub': {
      box('porcelain', W, H, D, 0, H / 2, 0);
      box('black', W - 0.18, 0.02, D - 0.16, 0, H + 0.001, 0);
      box('chrome', 0.05, 0.16, 0.05, W / 2 - 0.12, H + 0.08, 0);
      box('chrome', 0.14, 0.03, 0.04, W / 2 - 0.18, H + 0.15, 0);
      break;
    }
    case 'washer': {
      box('appliance', W, H, D, 0, H / 2, 0);
      box('black', W, 0.1, 0.02, 0, H - 0.1, f);
      add('black', place(cylGeo('black', Math.min(W, D) * 0.3, 0.03, 0, H * 0.45, f, 16).rotateX(Math.PI / 2)));
      break;
    }
    case 'safe': {
      box('metal', W, H, D, 0, H / 2, 0);
      box('chrome', W * 0.78, H * 0.78, 0.02, 0, H / 2, f);
      add('black', place(cylGeo('black', 0.07, 0.04, -W * 0.12, H * 0.55, f + 0.02, 12).rotateX(Math.PI / 2)));
      box('chrome', 0.03, 0.16, 0.04, W * 0.2, H * 0.5, f + 0.03);
      break;
    }
    case 'serverrack': {
      box('black', W, H, D, 0, H / 2, 0);
      for (let i = 0; i < 9; i++) {
        const y = 0.2 + i * ((H - 0.3) / 9);
        box('metal', W * 0.86, 0.03, 0.02, 0, y, f);
        if (i % 3 !== 1) box(i % 2 ? 'led' : 'ledAmber', 0.03, 0.02, 0.02, -W * 0.34 + (i % 4) * 0.05, y + 0.06, f + 0.005);
      }
      break;
    }
    case 'tv': {
      box('black', W, H, D, 0, H / 2, 0);
      box('screen', W - 0.08, H - 0.08, 0.01, 0, H / 2, f + 0.002);
      box('black', 0.3, 0.03, 0.2, 0, -0.015, 0);
      break;
    }
    case 'floorlamp': {
      cyl('black', 0.16, 0.03, 0, 0.015, 0, 14);
      cyl('metal', 0.018, H - 0.3, 0, (H - 0.3) / 2, 0, 8);
      cyl('shade', 0.2, 0.3, 0, H - 0.15, 0, 16, 0.14);
      break;
    }
    case 'plant': {
      cyl('trim', 0.2, 0.34, 0, 0.17, 0, 12, 0.24);
      const r = (n: number): number => (Math.sin(n * 12.9898) * 43758.5453) % 1;
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4;
        const rr = 0.1 + Math.abs(r(i)) * 0.12;
        const g = new THREE.IcosahedronGeometry(0.16 + Math.abs(r(i + 20)) * 0.1, 0);
        g.scale(1, 1.3, 1);
        g.translate(Math.cos(a) * rr, 0.5 + (i % 4) * 0.16, Math.sin(a) * rr);
        add('leaf', place(g));
      }
      break;
    }
    case 'locker': {
      box(paint, W, H, D, 0, H / 2, 0);
      const doors = Math.max(1, Math.round((W > D ? W : D) / 0.45));
      const alongX = W > D;
      for (let i = 1; i < doors; i++) {
        const o = -((alongX ? W : D) / 2) + (i * (alongX ? W : D)) / doors;
        if (alongX) box('black', 0.012, H - 0.1, 0.01, o, H / 2, f + 0.002);
        else box('black', 0.01, H - 0.1, 0.012, f + 0.002, H / 2, o);
      }
      for (let i = 0; i < doors; i++) {
        const o = -((alongX ? W : D) / 2) + ((i + 0.5) * (alongX ? W : D)) / doors;
        if (alongX) box('chrome', 0.02, 0.1, 0.03, o + 0.12, H * 0.5, f + 0.015);
        else box('chrome', 0.03, 0.1, 0.02, f + 0.015, H * 0.5, o + 0.12);
      }
      break;
    }
    case 'bunk': {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box('metal', 0.05, H, 0.05, sx * (W / 2 - 0.03), H / 2, sz * (D / 2 - 0.03));
      for (const y of [0.32, H - 0.5]) {
        box('metal', W, 0.04, D, 0, y, 0);
        box('linen', W - 0.08, 0.14, D - 0.08, 0, y + 0.09, 0);
        box('fabric', W - 0.06, 0.05, D * 0.6, 0, y + 0.18, -D * 0.16);
      }
      box('metal', W, 0.04, 0.04, 0, H * 0.62, f - 0.03);
      break;
    }
    case 'dumpster': {
      box(paint, W, H * 0.82, D, 0, H * 0.41 + 0.08, 0);
      box('black', W + 0.06, 0.07, D + 0.06, 0, H - 0.035, 0);
      const longX = W > D;
      for (const s of [-0.3, 0.3]) {
        if (longX) box(paint, 0.06, H * 0.6, D + 0.05, s * W, H * 0.45, 0);
        else box(paint, W + 0.05, H * 0.6, 0.06, 0, H * 0.45, s * D);
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) cyl('rubber', 0.07, 0.08, sx * (W / 2 - 0.12), 0.04, sz * (D / 2 - 0.12), 8);
      break;
    }
    case 'tires': {
      const n = 3;
      const th = H / n;
      for (let i = 0; i < n; i++) {
        cyl('rubber', W / 2, th * 0.9, 0, th * (i + 0.5), 0, 16);
        cyl('black', W * 0.26, th * 0.92, 0, th * (i + 0.5), 0, 12);
      }
      break;
    }
    case 'acunit': {
      box('appliance', W, H, D, 0, H / 2, 0);
      add('black', place(cylGeo('black', Math.min(H * 0.36, W * 0.3), 0.02, 0, H * 0.5, f, 16).rotateX(Math.PI / 2)));
      box('metal', W * 0.9, 0.04, 0.03, 0, H * 0.12, f);
      break;
    }
    case 'cone': {
      box('cone', W, 0.03, D, 0, 0.015, 0);
      cyl('cone', W * 0.36, H - 0.03, 0, (H + 0.03) / 2, 0, 12, 0.03);
      cyl('white', W * 0.25, H * 0.2, 0, H * 0.55, 0, 12, W * 0.18);
      break;
    }
    case 'tank': {
      const r = W / 2 - 0.05;
      cyl('tank', r, H - 0.5, 0, (H - 0.5) / 2 + 0.2, 0, 20);
      const dome = new THREE.SphereGeometry(r, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
      dome.scale(1, 0.4, 1);
      dome.translate(0, H - 0.3, 0);
      add('tank', place(dome));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        box('metal', 0.1, 0.3, 0.1, Math.cos(a) * r * 0.8, 0.15, Math.sin(a) * r * 0.8);
      }
      for (let i = 0; i < 6; i++) box('metal', 0.34, 0.03, 0.03, 0, 0.4 + i * 0.36, f - 0.02);
      box('metal', 0.03, H - 0.6, 0.03, -0.17, H / 2, f - 0.02);
      box('metal', 0.03, H - 0.6, 0.03, 0.17, H / 2, f - 0.02);
      break;
    }
    case 'floodlight': {
      cyl('metal', 0.06, H - 0.5, 0, (H - 0.5) / 2, 0, 8);
      box('metal', 1.3, 0.06, 0.06, 0, H - 0.5, 0);
      for (const sx of [-0.45, 0.45]) {
        box('black', 0.42, 0.3, 0.22, sx, H - 0.28, 0.04);
        box('lamp', 0.36, 0.24, 0.02, sx, H - 0.28, 0.16);
      }
      cyl('black', 0.22, 0.06, 0, 0.03, 0, 10);
      break;
    }
    case 'sedan':
    case 'suv':
    case 'armoredsuv': {
      const suv = p.kind !== 'sedan';
      const wr = suv ? 0.38 : 0.33;
      const bodyH = suv ? 0.72 : 0.56;
      const cabinH = H - wr - bodyH - 0.06;
      const cabinL = L(suv ? 0.62 : 0.5, D);
      box(paint, W, bodyH, D, 0, wr + bodyH / 2, 0);
      box('black', W + 0.02, 0.1, D + 0.04, 0, wr + 0.08, 0); // sill
      box('carglass', W * 0.9, cabinH, cabinL, 0, wr + bodyH + cabinH / 2, suv ? -D * 0.06 : -D * 0.03, 0);
      box(paint, W * 0.86, 0.06, cabinL * 0.94, 0, wr + bodyH + cabinH + 0.03, suv ? -D * 0.06 : -D * 0.03);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) box(paint, 0.07, cabinH, 0.09, sx * W * 0.44, wr + bodyH + cabinH / 2, (suv ? -D * 0.06 : -D * 0.03) + sz * cabinL * 0.47);
        box(paint, 0.14, 0.1, 0.08, sx * (W / 2 + 0.05), wr + bodyH + 0.02, D * 0.16); // mirrors
        wheel(wr, 0.24, sx * (W / 2 - 0.1), D / 2 - 0.85);
        wheel(wr, 0.24, sx * (W / 2 - 0.1), -D / 2 + 0.85);
        box('headlight', 0.32, 0.13, 0.04, sx * W * 0.32, wr + bodyH * 0.62, f);
        box('taillight', 0.3, 0.11, 0.04, sx * W * 0.33, wr + bodyH * 0.66, -f);
      }
      box('black', W * 0.98, 0.2, 0.12, 0, wr + 0.12, f - 0.02); // bumpers
      box('black', W * 0.98, 0.2, 0.12, 0, wr + 0.12, -f + 0.02);
      box('black', W * 0.5, 0.14, 0.03, 0, wr + bodyH * 0.38, f + 0.005); // grille
      break;
    }
    case 'pickup':
    case 'milpickup': {
      const wr = 0.4;
      const bodyH = 0.62;
      box(paint, W, bodyH, D, 0, wr + bodyH / 2, 0);
      box('black', W + 0.02, 0.12, D + 0.04, 0, wr + 0.08, 0);
      const cabL = D * 0.34;
      const cabZ = D * 0.1;
      const cabH = H - wr - bodyH - 0.06;
      box('carglass', W * 0.9, cabH, cabL, 0, wr + bodyH + cabH / 2, cabZ);
      box(paint, W * 0.88, 0.06, cabL * 0.96, 0, wr + bodyH + cabH + 0.03, cabZ);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) box(paint, 0.08, cabH, 0.09, sx * W * 0.44, wr + bodyH + cabH / 2, cabZ + sz * cabL * 0.47);
        box(paint, 0.07, 0.36, D * 0.36, sx * (W / 2 - 0.035), wr + bodyH + 0.18, -D * 0.3); // bed sides
        box(paint, 0.16, 0.12, 0.08, sx * (W / 2 + 0.06), wr + bodyH + 0.04, D * 0.3);
        wheel(wr, 0.28, sx * (W / 2 - 0.12), D / 2 - 0.95);
        wheel(wr, 0.28, sx * (W / 2 - 0.12), -D / 2 + 0.95);
        box('headlight', 0.32, 0.16, 0.04, sx * W * 0.33, wr + bodyH * 0.66, f);
        box('taillight', 0.1, 0.26, 0.04, sx * W * 0.44, wr + bodyH * 0.7, -f);
      }
      box(paint, W, 0.36, 0.07, 0, wr + bodyH + 0.18, -D / 2 + 0.035); // tailgate
      box('black', W * 0.98, 0.24, 0.14, 0, wr + 0.12, f - 0.02);
      box('black', W * 0.98, 0.24, 0.14, 0, wr + 0.12, -f + 0.02);
      box('black', W * 0.55, 0.2, 0.03, 0, wr + bodyH * 0.55, f + 0.005);
      break;
    }
    case 'van': {
      const wr = 0.36;
      const rearL = D * 0.72;
      const rearZ = -D / 2 + rearL / 2;
      box(paint, W, H - wr - 0.1, rearL, 0, wr + (H - wr - 0.1) / 2, rearZ);
      box('carglass', W * 0.9, 0.62, D * 0.16, 0, wr + 1.0, D / 2 - D * 0.2, 0);
      box(paint, W * 0.94, 0.9, D * 0.16, 0, wr + 0.45, D / 2 - D * 0.08);
      box(paint, W * 0.94, H - wr - 0.72, D * 0.2, 0, wr + 0.9 + (H - wr - 0.72) / 2, D / 2 - D * 0.26);
      box('black', W + 0.02, 0.14, D + 0.04, 0, wr + 0.08, 0);
      for (const sx of [-1, 1]) {
        wheel(wr, 0.26, sx * (W / 2 - 0.11), D / 2 - 0.9);
        wheel(wr, 0.26, sx * (W / 2 - 0.11), -D / 2 + 0.95);
        box('headlight', 0.3, 0.16, 0.04, sx * W * 0.33, wr + 0.52, f);
        box('taillight', 0.1, 0.34, 0.04, sx * W * 0.44, wr + 0.9, -f);
        box('black', 0.02, H - wr - 0.5, 0.02, sx * W * 0.25, wr + (H - wr) / 2, -f - 0.002); // rear door split
      }
      box('black', W * 0.98, 0.24, 0.14, 0, wr + 0.1, f - 0.02);
      box('black', W * 0.98, 0.24, 0.14, 0, wr + 0.1, -f + 0.02);
      break;
    }
    case 'truck': {
      const wr = 0.5;
      const cabL = 1.9;
      const cabZ = f - cabL / 2;
      box('black', W * 0.62, 0.42, D - 0.5, 0, wr + 0.3, 0); // chassis
      box(paint, W * 0.94, 1.75, cabL, 0, wr + 0.5 + 0.875, cabZ);
      box('carglass', W * 0.86, 0.7, 0.05, 0, wr + 1.65, f + 0.002);
      box('carglass', W * 0.96, 0.6, cabL * 0.5, 0, wr + 1.65, cabZ + 0.1);
      const boxL = D - cabL - 0.25;
      box('cargo', W, H - wr - 0.75, boxL, 0, wr + 0.75 + (H - wr - 0.75) / 2, -D / 2 + boxL / 2);
      box('metal', W + 0.04, 0.1, boxL + 0.04, 0, wr + 0.78, -D / 2 + boxL / 2);
      for (const sx of [-1, 1]) {
        wheel(wr, 0.32, sx * (W / 2 - 0.14), f - 1.05);
        wheel(wr, 0.34, sx * (W / 2 - 0.16), -D / 2 + 1.5);
        wheel(wr, 0.34, sx * (W / 2 - 0.16), -D / 2 + 2.6);
        box('headlight', 0.3, 0.2, 0.04, sx * W * 0.34, wr + 0.75, f);
        box('taillight', 0.16, 0.2, 0.04, sx * W * 0.4, wr + 0.6, -f);
        box('black', 0.1, 0.5, 0.12, sx * (W / 2 + 0.08), wr + 1.6, f - 0.2); // mirrors
      }
      box('black', W * 0.96, 0.34, 0.16, 0, wr + 0.42, f - 0.04);
      box('black', W * 0.96, 0.2, 0.12, 0, wr + 0.42, -f + 0.04);
      box('chrome', W * 0.5, 0.3, 0.03, 0, wr + 1.0, f + 0.005);
      break;
    }
    default:
      box('metal', W, H, D, 0, H / 2, 0);
  }
}

const L = (k: number, D: number): number => D * k;
