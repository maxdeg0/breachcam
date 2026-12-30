// Small geometry helpers shared by the level and prop builders. Everything is emitted in world
// space with world-scaled UVs, so it can be merged per material into a handful of draw calls.
import * as THREE from 'three';
import { TEX_WORLD, type TexId } from './textures';

/** BoxGeometry with world-scaled UVs (so textures keep their texel density on props). */
export function boxGeo(key: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, rotY = 0, uo = 0, vo = 0, shearZ = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const dims: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * dims[f]![0]) / size + uo, (uv.getY(i) * dims[f]![1]) / size + vo);
    }
  }
  if (shearZ) {
    // lean the top face along Z (sloped windscreens, bonnets)
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0) pos.setZ(i, pos.getZ(i) + shearZ);
    g.computeVertexNormals();
  }
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

/** Upright cylinder with world-scaled UVs. */
export function cylGeo(key: string, r: number, h: number, x: number, y: number, z: number, seg = 12, rTop = r): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, r, h, seg);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * r * 6.283) / size, (uv.getY(i) * h) / size);
  g.translate(x, y, z);
  return g;
}

/** Cylinder lying along X (wheels, axles). */
export function cylXGeo(key: string, r: number, len: number, x: number, y: number, z: number, seg = 14): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** Horizontal pipe/conduit run along X or Z. */
export function pipeGeo(key: string, r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'z'): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, 8);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * r * 6.283) / size, (uv.getY(i) * len) / size);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** A box stretched between two points (sloped handrails, braces). */
export function barGeo(key: string, a: [number, number, number], b: [number, number, number], thick = 0.05): THREE.BufferGeometry {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const g = new THREE.BoxGeometry(thick, thick, len);
  const size = TEX_WORLD[key as TexId] ?? 1;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * len) / size, (uv.getY(i) * thick) / size);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx / len, dy / len, dz / len));
  g.applyQuaternion(q);
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return g;
}
