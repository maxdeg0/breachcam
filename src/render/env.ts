// Night sky, moonlight and searchlights: the parts of a map that are "atmosphere" rather than geometry.
import * as THREE from 'three';
import { raycastBoxes } from '../../shared/collision';
import type { MapBounds, MapDef, MapTheme } from '../../shared/map';
import { dirFromYawPitch } from '../../shared/math';
import { beamGeometry, beamMaterial } from './beam';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // always on the far plane
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform float uClouds;
varying vec3 vDir;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + 7.1;
    a *= 0.5;
  }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(h, 0.5));
  col += uGlow * exp(-h * 7.0); // lit town beyond the walls
  // moon: hard disc with a soft halo
  float m = max(dot(d, uMoonDir), 0.0);
  float disc = smoothstep(0.99935, 0.99965, m);
  float halo = pow(m, 260.0) * 0.45 + pow(m, 24.0) * 0.07;
  // broken cloud: a flat layer overhead, lit by the moon where it passes near it
  float cover = 0.0;
  if (uClouds > 0.0 && d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.22);
    float n = fbm(vec3(uv * 1.15 + vec2(3.1, 1.7), 0.6));
    cover = smoothstep(0.52 - 0.16 * uClouds, 0.78, n) * smoothstep(0.02, 0.3, d.y) * min(1.0, uClouds * 1.5);
    float lit = 0.05 + 0.5 * pow(m, 5.0) + 0.12 * pow(m, 1.5);
    vec3 cloud = uHorizon * 0.75 + uMoonColor * lit * (0.35 + 0.65 * smoothstep(0.5, 0.95, n));
    col = mix(col, cloud, cover * 0.85);
  }
  // stars: one candidate per cell of a fine 3D grid, only above the horizon and only through the gaps
  vec3 q = d * 150.0;
  vec3 g = floor(q);
  float s = hash(g);
  float star = step(0.9925, s) * smoothstep(0.4, 0.0, length(fract(q) - 0.5)) * smoothstep(0.03, 0.3, d.y);
  col += vec3(0.75, 0.82, 1.0) * star * (0.35 + 0.65 * hash(g + 7.0)) * (1.0 - cover);
  col += uMoonColor * (disc * 1.5 * (1.0 - 0.7 * cover) + halo);
  gl_FragColor = vec4(col, 1.0);
}`;

/** Inverted dome that follows the camera: gradient, stars and the moon. */
export function buildSky(theme: MapTheme): { mesh: THREE.Mesh; dispose(): void } {
  const moon = theme.moon?.dir ?? [0, 1, 0];
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uTop: { value: new THREE.Color(theme.skyTop ?? 0x03060d) },
      uHorizon: { value: new THREE.Color(theme.skyHorizon ?? theme.fogColor) },
      uGlow: { value: new THREE.Color(theme.skyGlow ?? 0x000000) },
      uClouds: { value: theme.clouds ?? 0 },
      uMoonDir: { value: new THREE.Vector3(moon[0], moon[1], moon[2]).normalize() },
      uMoonColor: { value: new THREE.Color(theme.moon?.color ?? 0x9fb8ff) },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const geo = new THREE.SphereGeometry(8, 32, 16);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 900; // after the opaque world, so it only shades pixels nothing else covered
  mesh.name = 'sky';
  return { mesh, dispose: () => { geo.dispose(); mat.dispose(); } };
}

/** Moonlight with a shadow map that is rendered once per level (the map is static). */
export function buildMoon(theme: MapTheme, bounds: MapBounds, shadowSize: number): { light: THREE.DirectionalLight; refresh(): void; dispose(): void } {
  const m = theme.moon!;
  const dir = new THREE.Vector3(m.dir[0], m.dir[1], m.dir[2]).normalize();
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const R = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + 6;
  const light = new THREE.DirectionalLight(m.color, m.intensity);
  light.position.set(cx + dir.x * 90, dir.y * 90, cz + dir.z * 90);
  light.target.position.set(cx, 0, cz);
  light.castShadow = true;
  light.shadow.mapSize.set(shadowSize, shadowSize);
  const cam = light.shadow.camera;
  cam.left = -R;
  cam.right = R;
  cam.top = R;
  cam.bottom = -R;
  cam.near = 20;
  cam.far = 170;
  cam.updateProjectionMatrix();
  light.shadow.bias = -0.0007;
  light.shadow.normalBias = 0.06;
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  return {
    light,
    refresh: () => {
      light.shadow.needsUpdate = true;
    },
    dispose: () => {
      light.shadow.map?.dispose();
      light.dispose();
    },
  };
}

export interface Searchlight {
  group: THREE.Group;
  update(time: number): void;
  dispose(): void;
}

/** Sweeping searchlight: lamp head, additive beam through the haze and a pool of light where it lands. */
export function buildSearchlight(def: Extract<MapDef['decor'][number], { kind: 'spot' }>, map: MapDef, glow: THREE.Texture): Searchlight {
  const group = new THREE.Group();
  group.position.set(def.x, def.y, def.z);
  const owned: { dispose(): void }[] = [];
  const headGeo = new THREE.BoxGeometry(0.5, 0.5, 0.6);
  const headMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5, metalness: 0.6 });
  const lensGeo = new THREE.CircleGeometry(0.22, 20);
  const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.2, 3.6), fog: false });
  const beamGeo = beamGeometry(46, 0.085, 20);
  const beamMat = beamMaterial(46, 0xdfe8ff, 0.2);
  const poolGeo = new THREE.PlaneGeometry(1, 1);
  const poolMat = new THREE.MeshBasicMaterial({ map: glow, color: 0xcfdcff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  owned.push(headGeo, headMat, lensGeo, lensMat, beamGeo, beamMat, poolGeo, poolMat);
  const pivot = new THREE.Group();
  pivot.rotation.order = 'YXZ';
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.z = -0.1;
  const lens = new THREE.Mesh(lensGeo, lensMat);
  lens.rotation.y = Math.PI;
  lens.position.z = -0.41;
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.z = -0.4;
  beam.renderOrder = 6;
  pivot.add(head, lens, beam);
  group.add(pivot);
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.renderOrder = 3;
  const zAxis = new THREE.Vector3(0, 0, 1);
  const n = new THREE.Vector3();
  const update = (time: number): void => {
    const k = 0.5 + 0.5 * Math.sin(time * def.speed + def.phase);
    const yaw = def.yaw0 + (def.yaw1 - def.yaw0) * k;
    const pitch = def.pitch ?? -0.25;
    pivot.rotation.set(pitch, yaw, 0);
    const d = dirFromYawPitch(yaw, pitch);
    const hit = raycastBoxes([def.x, def.y, def.z], d, map.colliders, 90);
    const t = hit ? hit.t : 90;
    pool.position.set(def.x + d[0] * t, def.y + d[1] * t, def.z + d[2] * t);
    if (hit) n.set(hit.n[0], hit.n[1], hit.n[2]);
    else n.set(0, 1, 0);
    pool.position.addScaledVector(n, 0.03);
    pool.quaternion.setFromUnitVectors(zAxis, n);
    const size = 2.2 + t * 0.22;
    pool.scale.set(size, size, 1);
    poolMat.opacity = hit ? 0.5 : 0;
    beamMat.uniforms.uOpacity!.value = 0.2;
  };
  return { group, update, dispose: () => owned.forEach((o) => o.dispose()) };
}
