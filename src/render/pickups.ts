// Campaign markers in the 3D scene: glowing health pickups and the extraction beacons of the escort.
// Both are unlit on purpose: they have to read in a dark level that is lit only by the weapon light.
import * as THREE from 'three';
import type { Vec3 } from '../../shared/math';
import { radialTexture } from './textures';

interface Kit {
  root: THREE.Group;
  halo: THREE.Sprite;
  baseY: number;
  phase: number;
  /** Seconds since it was picked up (0 = still on the floor). */
  gone: number;
  taken: boolean;
}

/** Blue medkits that float over their spot, turn slowly and pulse. */
export class Pickups {
  private readonly group = new THREE.Group();
  private readonly kits: Kit[] = [];
  private readonly boxGeo = new THREE.BoxGeometry(0.36, 0.2, 0.26);
  private readonly barGeo = new THREE.BoxGeometry(0.2, 0.02, 0.06);
  private readonly boxMat = new THREE.MeshBasicMaterial({ color: 0xc4d6ee });
  private readonly crossMat = new THREE.MeshBasicMaterial({ color: 0x1f7dff });
  private readonly haloTex = radialTexture(64, [
    [0, 'rgba(130,195,255,0.9)'],
    [0.4, 'rgba(60,140,255,0.32)'],
    [1, 'rgba(40,110,255,0)'],
  ]);

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  /** (Re)build the pickups of a mission. */
  set(list: { pos: Vec3 }[]): void {
    this.clear();
    list.forEach((p, i) => {
      const root = new THREE.Group();
      const box = new THREE.Mesh(this.boxGeo, this.boxMat);
      const across = new THREE.Mesh(this.barGeo, this.crossMat);
      const along = new THREE.Mesh(this.barGeo, this.crossMat);
      across.position.y = along.position.y = 0.105;
      along.rotation.y = Math.PI / 2;
      // the glow ignores the fog so a medkit can be found from across a dark room; walls still hide it
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.haloTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      halo.scale.set(1.15, 1.15, 1);
      root.add(box, across, along, halo);
      const baseY = p.pos[1] + 0.42;
      root.position.set(p.pos[0], baseY, p.pos[2]);
      this.group.add(root);
      this.kits.push({ root, halo, baseY, phase: i * 1.7, gone: 0, taken: false });
    });
  }

  /** The server says pickup `id` was used: it lifts off and vanishes. */
  take(id: number): void {
    const kit = this.kits[id];
    if (kit && !kit.taken) {
      kit.taken = true;
      kit.gone = 0;
    }
  }

  update(time: number, dt: number): void {
    for (const kit of this.kits) {
      if (kit.taken) {
        if (!kit.root.visible) continue;
        kit.gone += dt;
        const k = Math.min(1, kit.gone / 0.3);
        kit.root.position.y = kit.baseY + k * 0.5;
        kit.root.scale.setScalar(1 - k);
        kit.halo.material.opacity = 0.8 * (1 - k);
        if (k >= 1) kit.root.visible = false;
        continue;
      }
      kit.root.rotation.y = time * 0.9 + kit.phase;
      kit.root.position.y = kit.baseY + Math.sin(time * 2 + kit.phase) * 0.05;
      kit.halo.material.opacity = 0.5 + 0.22 * Math.sin(time * 3 + kit.phase);
    }
  }

  clear(): void {
    for (const kit of this.kits) {
      this.group.remove(kit.root);
      kit.halo.material.dispose();
    }
    this.kits.length = 0;
  }
}

/** Columns of green light over the extraction points; shown while the hostage is being escorted out. */
export class ExtractionBeacons {
  private readonly group = new THREE.Group();
  private readonly geo = new THREE.CylinderGeometry(2.6, 2.6, 7, 28, 1, true);
  private readonly ringGeo = new THREE.RingGeometry(2.35, 2.6, 40);
  private readonly mat = new THREE.MeshBasicMaterial({ color: 0x6dffa8, transparent: true, opacity: 0.12, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  private readonly ringMat = new THREE.MeshBasicMaterial({ color: 0x8dffc0, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  private shown = false;

  constructor(scene: THREE.Scene) {
    this.group.visible = false;
    scene.add(this.group);
  }

  set(points: Vec3[]): void {
    this.clear();
    for (const p of points) {
      const column = new THREE.Mesh(this.geo, this.mat);
      column.position.set(p[0], p[1] + 3.5, p[2]);
      const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p[0], p[1] + 0.04, p[2]);
      this.group.add(column, ring);
    }
  }

  show(v: boolean): void {
    this.shown = v;
    this.group.visible = v;
  }

  update(time: number): void {
    if (!this.shown) return;
    this.mat.opacity = 0.09 + 0.05 * Math.sin(time * 2.4);
    this.ringMat.opacity = 0.4 + 0.2 * Math.sin(time * 2.4 + 1);
  }

  clear(): void {
    this.group.clear();
    this.show(false);
  }
}
