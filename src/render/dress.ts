// Decor pass: everything in a map's `decor` list (visual-only dressing) plus the moon shafts.
import * as THREE from 'three';
import type { DecorDef } from '../../shared/map';
import { mulberry32, type Vec3 } from '../../shared/math';
import { addFixture, emitBox, type BuildCtx } from './build';
import { decalGroup, decalTexture, decalUV, type DecalGroup } from './decals';
import { buildSearchlight } from './env';
import { barGeo, boxGeo, cylGeo, pipeGeo } from './geo';
import { posterTexture, posterUV } from './posters';

/** Soft, cloudy alpha for the haze layers. */
function hazeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const r = mulberry32(77);
  for (let i = 0; i < 60; i++) {
    const x = r() * 256;
    const y = r() * 256;
    const rad = 24 + r() * 60;
    for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]] as const) {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1.2);
  return t;
}

/** Stencilled lettering on a wall or the ground. */
function textTexture(text: string, w: number, h: number, color: string, ring = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.max(32, Math.round((512 * h) / w));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  if (ring) {
    ctx.strokeStyle = color;
    ctx.lineWidth = c.height * 0.05;
    ctx.beginPath();
    ctx.arc(c.width / 2, c.height / 2, c.height * 0.44, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.font = `700 ${Math.round(c.height * (ring ? 0.2 : 0.72))}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2 + c.height * 0.03);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const SHAFT_VERT = /* glsl */ `
attribute float aT;
varying float vT;
void main() {
  vT = aT;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SHAFT_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vT;
void main() {
  gl_FragColor = vec4(uColor * (uOpacity * (1.0 - 0.8 * vT) * smoothstep(0.0, 0.05, vT)), 1.0);
}`;

export function applyDecor(ctx: BuildCtx): void {
  const { map, bufs, addGeo, group, owned, rand } = ctx;
  const glass: THREE.BufferGeometry[] = [];
  const shaftPos: number[] = [];
  const shaftT: number[] = [];
  const shaftIdx: number[] = [];
  const poolPos: number[] = [];
  const poolUv: number[] = [];
  const poolIdx: number[] = [];
  // ground decals: one buffer per material (matt paint / stains, wet puddles, metal covers)
  const decals: Record<DecalGroup, { pos: number[]; nor: number[]; uv: number[]; idx: number[] }> = {
    matt: { pos: [], nor: [], uv: [], idx: [] },
    wet: { pos: [], nor: [], uv: [], idx: [] },
    metal: { pos: [], nor: [], uv: [], idx: [] },
  };
  const posters: { pos: number[]; nor: number[]; uv: number[]; idx: number[] } = { pos: [], nor: [], uv: [], idx: [] };
  const moon = map.theme.moon;
  const L: Vec3 | null = moon ? (() => {
    const n = Math.hypot(moon.dir[0], moon.dir[1], moon.dir[2]);
    return [-moon.dir[0] / n, -moon.dir[1] / n, -moon.dir[2] / n];
  })() : null;
  const inCollider = (p: Vec3): boolean => map.colliders.some((b) => p[0] > b.min[0] && p[0] < b.max[0] && p[1] > b.min[1] && p[1] < b.max[1] && p[2] > b.min[2] && p[2] < b.max[2]);
  const flat = (key: string, x: number, y: number, z: number, sx: number, sz: number, color: number, opacity: number): void => {
    const g = new THREE.PlaneGeometry(sx, sz);
    const m = new THREE.MeshBasicMaterial({ map: ctx.glowTex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    owned.push(g, m);
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.renderOrder = 2;
    group.add(mesh);
    void key;
  };

  for (const d of map.decor) {
    switch (d.kind) {
      case 'vboxes':
        for (const v of d.boxes) {
          emitBox(bufs, v.min, v.max, v.mat, v.mat, undefined, undefined, (axis, sign) => (axis === 'y' ? (sign > 0 ? (v.skip?.includes('top') ?? false) : (v.skip?.includes('bottom') ?? false)) : (v.skip?.includes('sides') ?? false)));
        }
        break;
      case 'pipe': {
        const alongX = Math.abs(d.x1 - d.x0) > Math.abs(d.z1 - d.z0);
        const len = alongX ? Math.abs(d.x1 - d.x0) : Math.abs(d.z1 - d.z0);
        const cx = (d.x0 + d.x1) / 2;
        const cz = (d.z0 + d.z1) / 2;
        addGeo('pipe', pipeGeo('pipe', d.r, len, cx, d.y, cz, alongX ? 'x' : 'z'));
        const hang = d.hang ?? 3;
        if (hang > d.y + 0.05) {
          for (let t = 1; t < len; t += 2.2) {
            const f = t / len - 0.5;
            addGeo('metal', boxGeo('metal', alongX ? 0.03 : 0.05, hang - d.y, alongX ? 0.05 : 0.03, alongX ? cx + f * len : d.x0, (hang + d.y) / 2, alongX ? d.z0 : cz + f * len)); // hanger strap
          }
        }
        break;
      }
      case 'clutter': {
        const y = d.y ?? 0;
        const w = 0.28 + rand() * 0.22;
        const h = 0.18 + rand() * 0.16;
        const dd = 0.24 + rand() * 0.2;
        const rot = (rand() - 0.5) * 0.9;
        addGeo('x:cardboard', boxGeo('cardboard', w, h, dd, d.x, y + h / 2, d.z, rot));
        const slot = { x: d.x, y, z: d.z, w, h, d: dd, rot, stacked: rand() < 0.45, x2: 0, z2: 0, w2: 0, h2: 0, d2: 0, rot2: 0 };
        if (slot.stacked) {
          slot.w2 = w * 0.7;
          slot.h2 = h * 0.8;
          slot.d2 = dd * 0.75;
          slot.x2 = d.x + (rand() - 0.5) * 0.06;
          slot.z2 = d.z + (rand() - 0.5) * 0.06;
          slot.rot2 = rot + (rand() - 0.5) * 0.8;
          addGeo('x:cardboard', boxGeo('cardboard', slot.w2, slot.h2, slot.d2, slot.x2, y + h + slot.h2 / 2, slot.z2, slot.rot2));
        }
        ctx.clutter.push(slot);
        for (let k = 0; k < 2; k++) {
          const s = 0.04 + rand() * 0.09;
          addGeo('debris', boxGeo('debris', s, s * 0.4, s * (0.6 + rand() * 0.8), d.x + (rand() - 0.5) * 0.8, y + s * 0.2, d.z + (rand() - 0.5) * 0.8, rand() * 3));
        }
        break;
      }
      case 'carton':
        ctx.cartons.push([d.x, d.y, d.z]);
        break;
      case 'ammo':
        ctx.ammo.push([d.x, d.y, d.z, d.rot]);
        break;
      case 'accent':
        addFixture(ctx, { pos: d.pos, color: d.color, intensity: d.intensity, flicker: 0, kind: 'accent' }, d.pos[0] * 3.1 + d.pos[2]);
        break;
      case 'finish':
        break; // handled by finishLookup
      case 'haze': {
        const tex = hazeTexture();
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: d.color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
        const g = new THREE.PlaneGeometry(d.w, d.d);
        owned.push(tex, mat, g);
        for (const y of d.ys) {
          const p = new THREE.Mesh(g, mat);
          p.rotation.x = -Math.PI / 2;
          p.position.set(d.x, y, d.z);
          p.renderOrder = 2;
          group.add(p);
        }
        ctx.spinners.push({ update: (time) => (tex.offset.x = time * 0.004) }); // the haze drifts
        break;
      }
      case 'window': {
        const alongX = d.axis === 'x';
        // box given as (along the wall, height, across the wall), centred on the opening
        const wb = (key: string, l: number, hy: number, dep: number, off: number, cy: number): void => {
          addGeo(key, alongX ? boxGeo(key, l, hy, dep, d.x + off, cy, d.z) : boxGeo(key, dep, hy, l, d.x, cy, d.z + off));
        };
        wb('trim', d.w + 0.12, 0.05, d.t + 0.14, 0, d.y - 0.025); // sill board
        wb('trim', d.w, 0.05, d.t + 0.04, 0, d.y + d.h - 0.025);
        for (const s of [-1, 1]) wb('trim', 0.05, d.h, d.t + 0.04, s * (d.w / 2 - 0.025), d.y + d.h / 2);
        wb('trim', 0.04, d.h, 0.05, 0, d.y + d.h / 2); // mullions
        wb('trim', d.w, 0.04, 0.05, 0, d.y + d.h * 0.5);
        const pane = new THREE.BoxGeometry(d.w - 0.08, d.h - 0.08, 0.012);
        if (!alongX) pane.rotateY(Math.PI / 2);
        pane.translate(d.x, d.y + d.h / 2, d.z);
        glass.push(pane);
        // moonlight falling through the window onto the floor
        if (L && L[1] < -0.15 && d.floor !== undefined && d.y + d.h / 2 > d.floor + 0.6) {
          const cy = d.y + d.h / 2;
          const floor = d.floor;
          for (const s of [1, -1] as const) {
            const n: Vec3 = alongX ? [0, 0, s] : [s, 0, 0];
            if (L[0] * n[0] + L[2] * n[2] > -0.15) continue; // the moon is not on this side
            const out: Vec3 = [d.x + n[0] * (d.t / 2 + 0.5), cy, d.z + n[2] * (d.t / 2 + 0.5)];
            const inn: Vec3 = [d.x + L[0] * 0.6, cy + L[1] * 0.6, d.z + L[2] * 0.6];
            if (inCollider(out) || inCollider(inn)) continue;
            const base = shaftPos.length / 3;
            const corner = (off: number, y: number): Vec3 => (alongX ? [d.x + off, y, d.z - s * d.t * 0.5] : [d.x - s * d.t * 0.5, y, d.z + off]);
            const pts = [corner(-d.w / 2 + 0.05, d.y + 0.03), corner(d.w / 2 - 0.05, d.y + 0.03), corner(d.w / 2 - 0.05, d.y + d.h - 0.03), corner(-d.w / 2 + 0.05, d.y + d.h - 0.03)];
            const reach = (p: Vec3): number => (p[1] - floor) / -L[1];
            if (Math.max(...pts.map(reach)) > 14) continue;
            for (const p of pts) {
              const k = reach(p);
              shaftPos.push(p[0], p[1], p[2], p[0] + L[0] * k, floor + 0.01, p[2] + L[2] * k);
              shaftT.push(0, 1);
            }
            for (let i = 0; i < 4; i++) {
              const a = base + i * 2;
              const b = base + ((i + 1) % 4) * 2;
              shaftIdx.push(a, b, b + 1, a, b + 1, a + 1);
            }
            // the patch of moonlight the shaft lands on (a soft pool, whatever the floor is made of)
            const pb = poolPos.length / 3;
            for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
              const p = pts[u * 2 + v]!;
              const k = reach(p);
              poolPos.push(p[0] + L[0] * k, floor + 0.02, p[2] + L[2] * k);
              poolUv.push(u, v);
            }
            poolIdx.push(pb, pb + 1, pb + 2, pb, pb + 2, pb + 3);
            break;
          }
        }
        break;
      }
      case 'skylight': {
        const g = new THREE.PlaneGeometry(d.x1 - d.x0, d.z1 - d.z0);
        g.rotateX(-Math.PI / 2);
        g.translate((d.x0 + d.x1) / 2, d.y + 0.012, (d.z0 + d.z1) / 2);
        addGeo('skylight', g);
        const cx = (d.x0 + d.x1) / 2;
        const cz = (d.z0 + d.z1) / 2;
        addGeo('trim', boxGeo('trim', d.x1 - d.x0, 0.05, 0.06, cx, d.y + 0.025, cz));
        addGeo('trim', boxGeo('trim', 0.06, 0.05, d.z1 - d.z0, cx, d.y + 0.025, cz));
        break;
      }
      case 'rail': {
        const h = d.h ?? 1.05;
        const n = Math.max(1, Math.round(Math.hypot(d.x1 - d.x0, d.z1 - d.z0) / 1.3));
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          addGeo('rail', boxGeo('rail', 0.05, h, 0.05, d.x0 + (d.x1 - d.x0) * k, d.y + h / 2, d.z0 + (d.z1 - d.z0) * k));
        }
        addGeo('rail', barGeo('rail', [d.x0, d.y + h, d.z0], [d.x1, d.y + h, d.z1], 0.05));
        addGeo('rail', barGeo('rail', [d.x0, d.y + h * 0.5, d.z0], [d.x1, d.y + h * 0.5, d.z1], 0.035));
        addGeo('rail', barGeo('rail', [d.x0, d.y + 0.07, d.z0], [d.x1, d.y + 0.07, d.z1], 0.012));
        break;
      }
      case 'srail': {
        const [a, b] = [d.p0, d.p1];
        addGeo('rail', barGeo('rail', [a[0], a[1] + d.h, a[2]], [b[0], b[1] + d.h, b[2]], 0.05));
        addGeo('rail', barGeo('rail', [a[0], a[1] + d.h * 0.5, a[2]], [b[0], b[1] + d.h * 0.5, b[2]], 0.035));
        const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.9));
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          addGeo('rail', boxGeo('rail', 0.045, d.h + 0.1, 0.045, a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k + (d.h + 0.1) / 2 - 0.1, a[2] + (b[2] - a[2]) * k));
        }
        break;
      }
      case 'sign': {
        const tex = textTexture(d.text, d.w, d.h, '#d8d8cc');
        const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.25, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const g = new THREE.PlaneGeometry(d.w, d.h);
        owned.push(tex, mat, g);
        const m = new THREE.Mesh(g, mat);
        const off = 0.014 * d.face;
        if (d.axis === 'x') {
          m.position.set(d.x, d.y, d.z + off);
          m.rotation.y = d.face > 0 ? 0 : Math.PI;
        } else {
          m.position.set(d.x + off, d.y, d.z);
          m.rotation.y = d.face > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
        group.add(m);
        break;
      }
      case 'stripe': {
        const key = d.color === undefined ? 'hazard' : d.color === 0xc8a020 ? 'rail' : 'white';
        emitBox(bufs, [d.x0, d.y, d.z0], [d.x1, d.y + 0.004, d.z1], key, key, undefined, undefined, (axis, sign) => !(axis === 'y' && sign > 0), key, key);
        break;
      }
      case 'wire': {
        // razor wire: a concertina coil along the wall top, between Y-shaped arms carrying barbed strands
        const alongX = Math.abs(d.x1 - d.x0) >= Math.abs(d.z1 - d.z0);
        const len = Math.hypot(d.x1 - d.x0, d.z1 - d.z0);
        const px = alongX ? 0 : 1;
        const pz = alongX ? 1 : 0;
        const n = Math.floor(len / 0.45);
        for (let i = 0; i <= n; i++) {
          const k = n ? i / n : 0;
          const g = new THREE.TorusGeometry(0.2, 0.016, 3, 7);
          if (alongX) g.rotateY(Math.PI / 2);
          g.rotateZ(i * 0.9);
          g.translate(d.x0 + (d.x1 - d.x0) * k, d.y + 0.2, d.z0 + (d.z1 - d.z0) * k);
          addGeo('metal', g);
        }
        const arms = Math.max(1, Math.round(len / 3.2));
        for (let i = 0; i <= arms; i++) {
          const k = i / arms;
          const ax = d.x0 + (d.x1 - d.x0) * k;
          const az = d.z0 + (d.z1 - d.z0) * k;
          for (const sgn of [-1, 1]) addGeo('metal', barGeo('metal', [ax, d.y - 0.02, az], [ax + px * sgn * 0.34, d.y + 0.56, az + pz * sgn * 0.34], 0.04));
          addGeo('metal', boxGeo('metal', alongX ? 0.08 : 0.3, 0.03, alongX ? 0.3 : 0.08, ax, d.y + 0.015, az)); // foot plate
        }
        for (const sgn of [-1, 1]) {
          for (const [h, off] of [[0.3, 0.19], [0.54, 0.33]] as const) {
            const ox = px * sgn * off;
            const oz = pz * sgn * off;
            addGeo('metal', barGeo('metal', [d.x0 + ox, d.y + h, d.z0 + oz], [d.x1 + ox, d.y + h, d.z1 + oz], 0.014));
          }
        }
        break;
      }
      case 'exfil': {
        const tex = textTexture('EXFIL', 1.6, 1.6, '#8fe0a0', true);
        const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.2, roughness: 0.9, emissive: 0x16402a, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const g = new THREE.PlaneGeometry(1.6, 1.6);
        owned.push(tex, mat, g);
        const m = new THREE.Mesh(g, mat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(d.x, d.y + 0.012, d.z);
        group.add(m);
        addGeo('led', boxGeo('led', 0.03, 0.03, 0.16, d.x + 0.75, d.y + 0.015, d.z));
        break;
      }
      case 'bush': {
        const y = d.y ?? 0;
        for (let i = 0; i < 6; i++) {
          const g = new THREE.IcosahedronGeometry(d.s * (0.35 + rand() * 0.3), 1);
          g.scale(1, 0.8, 1);
          g.translate(d.x + (rand() - 0.5) * d.s, y + d.s * 0.3 + rand() * d.s * 0.3, d.z + (rand() - 0.5) * d.s);
          addGeo('leaf', g);
        }
        break;
      }
      case 'antenna': {
        addGeo('metal', cylGeo('metal', 0.03, d.h, d.x, d.y + d.h / 2, d.z, 6, 0.015));
        for (const k of [0.5, 0.7, 0.9]) addGeo('metal', boxGeo('metal', 0.5, 0.02, 0.02, d.x, d.y + d.h * k, d.z));
        const b = new THREE.SphereGeometry(0.05, 8, 6);
        b.translate(d.x, d.y + d.h + 0.03, d.z);
        addGeo('beacon', b);
        break;
      }
      case 'glow':
        flat('glow', d.x, d.y + 0.03, d.z, d.r * 2, d.r * 2, d.color, 0.3);
        break;
      case 'decal': {
        const g = decals[decalGroup(d.sprite)];
        const [u0, v0, u1, v1] = decalUV(d.sprite);
        const y = (d.y ?? 0) + 0.012;
        const c = Math.cos(d.rot ?? 0);
        const sn = Math.sin(d.rot ?? 0);
        const base = g.pos.length / 3;
        // corners in the order that faces up: (-w/2,-d/2) (-w/2,+d/2) (+w/2,+d/2) (+w/2,-d/2); the sprite's top edge is toward -Z
        for (const [sx, sz, u, v] of [[-1, -1, u0, v1], [-1, 1, u0, v0], [1, 1, u1, v0], [1, -1, u1, v1]] as const) {
          const lx = (sx * d.w) / 2;
          const lz = (sz * d.d) / 2;
          g.pos.push(d.x + lx * c + lz * sn, y, d.z - lx * sn + lz * c);
          g.nor.push(0, 1, 0);
          g.uv.push(u, v);
        }
        g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        break;
      }
      case 'poster': {
        const [u0, v0, u1, v1] = posterUV(d.art);
        const off = 0.016 * d.face;
        const base = posters.pos.length / 3;
        const hw = d.w / 2;
        const hh = d.h / 2;
        // bottom-left, bottom-right, top-right, top-left as seen from the side the poster faces
        const pts: [number, number][] = d.axis === 'x' ? (d.face > 0 ? [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] : [[hw, -hh], [-hw, -hh], [-hw, hh], [hw, hh]]) : d.face > 0 ? [[hw, -hh], [-hw, -hh], [-hw, hh], [hw, hh]] : [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
        const n: Vec3 = d.axis === 'x' ? [0, 0, d.face] : [d.face, 0, 0];
        pts.forEach(([a, b], i) => {
          if (d.axis === 'x') posters.pos.push(d.x + a, d.y + b, d.z + off);
          else posters.pos.push(d.x + off, d.y + b, d.z + a);
          posters.nor.push(...n);
          posters.uv.push(i === 0 || i === 3 ? u0 : u1, i < 2 ? v0 : v1);
        });
        posters.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        break;
      }
      case 'vpipe': {
        // drain pipe / conduit standing off a wall face, with brackets, a hopper head and a shoe
        const h = d.y1 - d.y0;
        const ax = d.axis === 'x' ? 0 : 1;
        const az = d.axis === 'x' ? 1 : 0;
        addGeo('pipe', cylGeo('pipe', d.r, h, d.x, d.y0 + h / 2, d.z, 8));
        for (let y = d.y0 + 0.5; y < d.y1 - 0.2; y += 1.6) {
          addGeo('metal', boxGeo('metal', ax ? 0.05 + d.r * 2 : 0.05, 0.05, ax ? 0.05 : 0.05 + d.r * 2, d.x - ax * d.face * (d.r + 0.02), y, d.z - az * d.face * (d.r + 0.02)));
        }
        addGeo('pipe', boxGeo('pipe', d.r * 2.6, 0.16, d.r * 2.6, d.x, d.y1 - 0.08, d.z)); // hopper
        addGeo('pipe', boxGeo('pipe', d.r * 2.4, 0.12, d.r * 2.4, d.x, d.y0 + 0.06, d.z)); // shoe
        break;
      }
      case 'boom': {
        // rising-arm barrier: red/white arm on the housing, counterweight behind the pivot
        const ca = Math.cos(d.raise);
        const sa = Math.sin(d.raise);
        const dx = Math.cos(d.yaw);
        const dz = -Math.sin(d.yaw);
        const ex = d.x + dx * d.len * ca;
        const ey = 1.0 + d.len * sa;
        const ez = d.z + dz * d.len * ca;
        const segs = 8;
        for (let i = 0; i < segs; i++) {
          const t0 = i / segs;
          const t1 = (i + 1) / segs;
          const key = i % 2 ? 'white' : 'taillight';
          addGeo(key, barGeo(key, [d.x + (ex - d.x) * t0, 1.0 + (ey - 1.0) * t0, d.z + (ez - d.z) * t0], [d.x + (ex - d.x) * t1, 1.0 + (ey - 1.0) * t1, d.z + (ez - d.z) * t1], 0.09));
        }
        addGeo('black', boxGeo('black', 0.34, 0.26, 0.22, d.x - dx * 0.32, 1.0 - 0.32 * sa, d.z - dz * 0.32, d.yaw));
        break;
      }
      case 'skyline': {
        // trees and dark buildings beyond the walls: shapes that only read against the sky
        const r = mulberry32(d.seed);
        const b = map.bounds;
        const cx = (b.minX + b.maxX) / 2;
        const cz = (b.minZ + b.maxZ) / 2;
        const hx = (b.maxX - b.minX) / 2;
        const hz = (b.maxZ - b.minZ) / 2;
        const keepOut = d.keepOut ?? [];
        const ring = (gap: number): [number, number] => {
          // a point `gap` metres outside the perimeter, spread evenly around it with some jitter
          const per = 2 * (hx + hz + gap * 2);
          let t = r() * per;
          if (t < hx + gap) return [cx - hx - gap + t, cz - hz - gap + (r() - 0.5) * 6];
          t -= hx + gap;
          if (t < hz + gap) return [cx + hx + gap + (r() - 0.5) * 6, cz - hz - gap + t];
          t -= hz + gap;
          if (t < hx + gap) return [cx + hx + gap - t, cz + hz + gap + (r() - 0.5) * 6];
          t -= hx + gap;
          return [cx - hx - gap + (r() - 0.5) * 6, cz + hz + gap - t];
        };
        const free = (x: number, z: number): boolean => !keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr);
        for (let i = 0; i < d.trees; i++) {
          let [x, z] = ring(7 + r() * 24);
          for (let tries = 0; tries < 12 && !free(x, z); tries++) [x, z] = ring(7 + r() * 24);
          const h = 6 + r() * 8;
          const s = 1.8 + r() * 2.2;
          addGeo('silhouette', cylGeo('silhouette', 0.22 + s * 0.05, h * 0.5, x, h * 0.25, z, 6, 0.14));
          const lobes = 3 + Math.floor(r() * 3);
          for (let k = 0; k < lobes; k++) {
            const g = new THREE.IcosahedronGeometry(s * (0.7 + r() * 0.5), 1);
            g.scale(1, 0.85 + r() * 0.5, 1);
            g.translate(x + (r() - 0.5) * s * 1.3, h * (0.55 + r() * 0.4), z + (r() - 0.5) * s * 1.3);
            addGeo('silhouette', g);
          }
        }
        for (let i = 0; i < d.blocks; i++) {
          let [x, z] = ring(16 + r() * 26);
          for (let tries = 0; tries < 12 && !free(x, z); tries++) [x, z] = ring(16 + r() * 26);
          const w = 8 + r() * 12;
          const dp = 8 + r() * 10;
          const h = 7 + r() * 16;
          addGeo('silhouette', boxGeo('silhouette', w, h, dp, x, h / 2, z));
          if (r() < 0.6) addGeo('silhouette', boxGeo('silhouette', w * 0.3, 2.2, dp * 0.3, x + (r() - 0.5) * w * 0.4, h + 1.1, z)); // roof plant
          if (r() < 0.5) addGeo('silhouette', cylGeo('silhouette', 0.06, 5, x + (r() - 0.5) * w * 0.6, h + 2.5, z, 5)); // mast
          // a few lit windows on the two faces that look at the compound
          const faces: [number, number, number, number][] = [[Math.sign(cx - x) || 1, 0, w, dp], [0, Math.sign(cz - z) || 1, dp, w]];
          for (const [fx, fz, depth, span] of faces) {
            const n = Math.floor(r() * 4);
            for (let k = 0; k < n; k++) {
              const wy = 2.5 + r() * Math.max(1, h - 4.5);
              const along = (r() - 0.5) * (span - 2.4);
              const px = fx !== 0 ? x + fx * (depth / 2 + 0.06) : x + along;
              const pz = fz !== 0 ? z + fz * (depth / 2 + 0.06) : z + along;
              addGeo('windowLit', boxGeo('windowLit', fx !== 0 ? 0.04 : 1.1, 1.3, fz !== 0 ? 0.04 : 1.1, px, wy, pz));
            }
          }
        }
        break;
      }
    }
  }

  const meshOf = (b: { pos: number[]; nor: number[]; uv: number[]; idx: number[] }, mat: THREE.Material, name: string, order: number): void => {
    if (!b.idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setIndex(b.idx);
    owned.push(g);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.renderOrder = order;
    m.name = name;
    group.add(m);
  };
  if (decals.matt.idx.length || decals.wet.idx.length || decals.metal.idx.length) {
    const tex = decalTexture();
    const offset = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 };
    const mats: Record<DecalGroup, THREE.MeshStandardMaterial> = {
      matt: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0, ...offset }),
      wet: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.07, metalness: 0, envMapIntensity: 1.6, ...offset }),
      metal: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.8, ...offset }),
    };
    owned.push(tex, mats.matt, mats.wet, mats.metal);
    meshOf(decals.matt, mats.matt, 'decals', 1);
    meshOf(decals.wet, mats.wet, 'puddles', 1);
    meshOf(decals.metal, mats.metal, 'covers', 1);
  }
  if (posters.idx.length) {
    const tex = posterTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: 0.84, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    owned.push(tex, mat);
    meshOf(posters, mat, 'posters', 1);
  }
  if (glass.length) {
    const merged = mergeGeometries(glass, false);
    for (const g of glass) g.dispose();
    if (merged) {
      owned.push(merged);
      const m = new THREE.Mesh(merged, ctx.mats.glass!);
      m.renderOrder = 5;
      m.name = 'glass';
      group.add(m);
    }
  }
  if (shaftPos.length && moon) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(shaftPos, 3));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(shaftT, 1));
    g.setIndex(shaftIdx);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      uniforms: { uColor: { value: new THREE.Color(moon.color) }, uOpacity: { value: 0.11 } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    owned.push(g, mat);
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 4;
    m.name = 'moonshafts';
    group.add(m);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(poolPos, 3));
    pg.setAttribute('uv', new THREE.Float32BufferAttribute(poolUv, 2));
    pg.setIndex(poolIdx);
    const pm = new THREE.MeshBasicMaterial({ map: ctx.glowTex, color: moon.color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    owned.push(pg, pm);
    const pools = new THREE.Mesh(pg, pm);
    pools.renderOrder = 3;
    pools.name = 'moonpools';
    group.add(pools);
  }
}

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
