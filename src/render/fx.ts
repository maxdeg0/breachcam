// Pooled transient effects in the world scene: muzzle flashes (+ lights), barrel smoke, tracers,
// bullet holes, shell casings. All pools are fixed-size so nothing allocates (or recompiles shaders) during play.
import * as THREE from 'three';
import { mulberry32 } from '../../shared/math';
import { radialTexture } from './textures';

interface Flash {
  group: THREE.Group;
  life: number;
}
interface Tracer {
  mesh: THREE.Mesh;
  life: number;
}
interface Shell {
  mesh: THREE.Mesh;
  floorY: number;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
}
interface Puff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  max: number;
}

/** Soft, lumpy blob for barrel smoke. */
function smokeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const r = mulberry32(5);
  for (let i = 0; i < 9; i++) {
    const x = 64 + (r() - 0.5) * 50;
    const y = 64 + (r() - 0.5) * 50;
    const rad = 18 + r() * 26;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.34)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const FLASH_I = 30;
const tmp = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const zAxis = new THREE.Vector3(0, 0, 1);

export class Fx {
  private readonly flashes: Flash[] = [];
  private readonly lights: THREE.PointLight[] = [];
  private readonly lightLife: number[] = [];
  private readonly tracers: Tracer[] = [];
  private readonly decals: THREE.Mesh[] = [];
  private readonly shells: Shell[] = [];
  private readonly puffs: Puff[] = [];
  private puffIdx = 0;
  private flashIdx = 0;
  private lightIdx = 0;
  private tracerIdx = 0;
  private decalIdx = 0;
  private shellIdx = 0;

  constructor(private readonly scene: THREE.Scene) {
    const tex = radialTexture(128, [
      [0, 'rgba(255,255,255,1)'],
      [0.2, 'rgba(255,230,160,0.95)'],
      [0.5, 'rgba(255,140,40,0.4)'],
      [1, 'rgba(255,80,0,0)'],
    ]);
    const fm = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(3, 2.2, 1.3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const side = new THREE.PlaneGeometry(0.5, 0.18);
    side.translate(0, 0, -0.18);
    for (let i = 0; i < 5; i++) {
      const group = new THREE.Group();
      const a = new THREE.Mesh(side, fm);
      const b = new THREE.Mesh(side, fm);
      b.rotation.z = Math.PI / 2;
      const front = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), fm);
      front.position.z = -0.06;
      group.add(a, b, front);
      group.visible = false;
      scene.add(group);
      this.flashes.push({ group, life: 0 });
    }
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb060, 0, 11, 2);
      scene.add(l);
      this.lights.push(l);
      this.lightLife.push(0);
    }
    const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.6, 0.9), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const tg = new THREE.CylinderGeometry(0.003, 0.003, 1, 5).rotateX(Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(tg, tm);
      mesh.visible = false;
      scene.add(mesh);
      this.tracers.push({ mesh, life: 0 });
    }
    const hole = radialTexture(64, [
      [0, 'rgba(0,0,0,1)'],
      [0.25, 'rgba(8,7,6,0.95)'],
      [0.55, 'rgba(30,27,24,0.5)'],
      [1, 'rgba(40,36,32,0)'],
    ]);
    const dm = new THREE.MeshBasicMaterial({ map: hole, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const dg = new THREE.PlaneGeometry(0.11, 0.11);
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(dg, dm);
      m.visible = false;
      scene.add(m);
      this.decals.push(m);
    }
    const brass = new THREE.MeshStandardMaterial({ color: 0xb08a3c, roughness: 0.35, metalness: 0.8 });
    const sg = new THREE.CylinderGeometry(0.0045, 0.0045, 0.03, 6);
    for (let i = 0; i < 10; i++) {
      const mesh = new THREE.Mesh(sg, brass);
      mesh.visible = false;
      scene.add(mesh);
      this.shells.push({ mesh, floorY: 0, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }
    const sm = smokeTexture();
    for (let i = 0; i < 14; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sm, transparent: true, opacity: 0, depthWrite: false, fog: false }));
      sprite.visible = false;
      scene.add(sprite);
      this.puffs.push({ sprite, vel: new THREE.Vector3(), life: 0, max: 1 });
    }
  }

  flash(pos: THREE.Vector3, dir: THREE.Vector3): void {
    const f = this.flashes[this.flashIdx++ % this.flashes.length]!;
    f.group.position.copy(pos);
    f.group.lookAt(tmp.copy(pos).sub(dir)); // the flash group is built facing -Z
    f.group.rotateZ(Math.random() * Math.PI * 2);
    const s = 0.8 + Math.random() * 0.6;
    f.group.scale.set(s, s, s);
    f.group.visible = true;
    f.life = 0.06;
    const i = this.lightIdx++ % this.lights.length;
    const l = this.lights[i]!;
    // well ahead of the muzzle: it should light the room, not bleach whoever is firing
    l.position.copy(pos).addScaledVector(dir, 0.9);
    l.intensity = FLASH_I;
    this.lightLife[i] = 0.07;
  }

  /** Barrel smoke: translucent wisps that drift forward, rise and thin out. */
  smoke(pos: THREE.Vector3, dir: THREE.Vector3, count = 2): void {
    for (let c = 0; c < count; c++) {
      const p = this.puffs[this.puffIdx++ % this.puffs.length]!;
      p.sprite.position.copy(pos).add(tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.05));
      // first puff is the gas jet, the rest are slow wisps curling up off the barrel
      const jet = c === 0;
      p.vel.copy(dir).multiplyScalar(jet ? 1.2 + Math.random() * 0.8 : 0.15 + Math.random() * 0.3);
      p.vel.x += (Math.random() - 0.5) * 0.16;
      p.vel.z += (Math.random() - 0.5) * 0.16;
      p.vel.y += jet ? 0.1 : 0.22 + Math.random() * 0.18;
      p.max = p.life = (jet ? 0.9 : 1.4) + Math.random() * 0.7;
      p.sprite.material.rotation = Math.random() * Math.PI * 2;
      p.sprite.scale.setScalar(0.08);
      p.sprite.visible = true;
    }
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers[this.tracerIdx++ % this.tracers.length]!;
    const len = from.distanceTo(to);
    if (len < 1.5) return;
    // streaks are capped at 18 m so a shot down the whole compound does not fill the frame
    const dir = tmpDir.copy(to).sub(from).normalize();
    const span = Math.min(len, 18);
    t.mesh.position.copy(from).addScaledVector(dir, span * 0.5);
    t.mesh.scale.set(1, 1, span);
    t.mesh.quaternion.setFromUnitVectors(zAxis, dir);
    t.mesh.visible = true;
    t.life = 0.07;
  }

  decal(point: THREE.Vector3, normal: THREE.Vector3): void {
    const m = this.decals[this.decalIdx++ % this.decals.length]!;
    m.position.copy(point).addScaledVector(normal, 0.006);
    m.quaternion.setFromUnitVectors(zAxis, normal);
    m.rotateZ(Math.random() * Math.PI * 2);
    const s = 0.8 + Math.random() * 0.6;
    m.scale.set(s, s, 1);
    m.visible = true;
  }

  shell(pos: THREE.Vector3, vel: THREE.Vector3, floorY = 0): void {
    const s = this.shells[this.shellIdx++ % this.shells.length]!;
    s.mesh.position.copy(pos);
    s.vel.copy(vel);
    s.floorY = floorY;
    s.spin.set(Math.random() * 20 - 10, Math.random() * 20 - 10, Math.random() * 20 - 10);
    s.mesh.visible = true;
    s.life = 1.4;
  }

  /** Drop everything transient (level change). */
  clear(): void {
    for (const f of this.flashes) {
      f.life = 0;
      f.group.visible = false;
    }
    for (const l of this.lights) l.intensity = 0;
    this.lightLife.fill(0);
    for (const t of this.tracers) {
      t.life = 0;
      t.mesh.visible = false;
    }
    for (const m of this.decals) m.visible = false;
    for (const sh of this.shells) {
      sh.life = 0;
      sh.mesh.visible = false;
    }
    for (const p of this.puffs) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }

  update(dt: number): void {
    for (const f of this.flashes) {
      if (f.life > 0) {
        f.life -= dt;
        if (f.life <= 0) f.group.visible = false;
      }
    }
    for (let i = 0; i < this.lights.length; i++) {
      if (this.lightLife[i]! > 0) {
        this.lightLife[i]! -= dt;
        this.lights[i]!.intensity = FLASH_I * Math.max(0, this.lightLife[i]! / 0.07);
      }
    }
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        if (t.life <= 0) t.mesh.visible = false;
      }
    }
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const t = 1 - p.life / p.max;
      p.vel.multiplyScalar(Math.max(0, 1 - 2.4 * dt));
      p.vel.y += 0.1 * dt;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.sprite.scale.setScalar(0.1 + 0.6 * Math.pow(t, 0.7));
      const m = p.sprite.material;
      m.opacity = 0.5 * Math.min(1, t * 14) * Math.pow(1 - t, 1.4);
      const hot = Math.max(0, 1 - t * 9); // lit by the muzzle flash for the first instants
      m.color.setRGB(0.4 + 0.6 * hot, 0.4 + 0.35 * hot, 0.42 + 0.08 * hot);
    }
    for (const s of this.shells) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.vel.y -= 9.8 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      if (s.mesh.position.y < s.floorY + 0.012) {
        s.mesh.position.y = s.floorY + 0.012;
        s.vel.y = Math.abs(s.vel.y) * 0.3;
        s.vel.x *= 0.5;
        s.vel.z *= 0.5;
        s.spin.multiplyScalar(0.4);
      }
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
      if (s.life <= 0) s.mesh.visible = false;
    }
  }
}
