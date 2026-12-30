// Humanoids: the real rigged Soldier.glb (Idle / Walk / Run) once it has loaded, with the procedural
// low-poly figure as an instant stand-in until then. Figures face -Z at yaw 0, feet at the root origin.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGLTF, loadSoldier } from './assets';
import { beamGeometry, beamMaterial } from './beam';
import { radialTexture } from './textures';

export type HumanoidKind = 'operator' | 'hostile' | 'hostage';

export interface Humanoid {
  root: THREE.Group;
  /** Gun muzzle (or chest for the hostage) in world space. */
  muzzle: THREE.Object3D;
  setDead(): void;
  setRescued(v: boolean): void;
  setFlashlight(on: boolean): void;
  /** `speed` in m/s drives the walk cycle; `aiming` raises the weapon; `pitch` tilts the aim (rad, + up). */
  update(dt: number, speed: number, aiming: boolean, pitch?: number): void;
}

interface SoldierAsset {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}
/** A Tripo-generated character: a rigged biped in a T-pose, 1 unit tall, facing +X. */
interface TripoAsset {
  scene: THREE.Object3D;
  rigged: boolean;
  height: number;
  ground: number;
  /** Yaw that turns the generated figure to face -Z. */
  yaw: number;
}
const TRIPO_FILES = { hostile: 'enemy_tactical', operator: 'operator_swat', hostage: 'hostage_civilian' } as const;
const tripo: Record<keyof typeof TRIPO_FILES, TripoAsset | null> = { hostile: null, operator: null, hostage: null };
let soldier: SoldierAsset | null = null;
const live = new Set<Figure>();
loadSoldier().then((gltf) => {
  if (!gltf) return;
  soldier = { scene: gltf.scene, clips: gltf.animations };
  for (const f of live) f.attach();
});
for (const kind of Object.keys(TRIPO_FILES) as (keyof typeof TRIPO_FILES)[]) {
  loadGLTF(`models/tripo/${TRIPO_FILES[kind]}.glb`).then((gltf) => {
    if (!gltf) return;
    let rigged = false;
    const at: Record<string, THREE.Vector3> = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) rigged = true;
      if ((o as THREE.Bone).isBone) at[o.name] = o.getWorldPosition(new THREE.Vector3());
    });
    const box = new THREE.Box3().setFromObject(gltf.scene);
    // facing = left x up, with left = L_Upperarm - R_Upperarm (the figure stands in a T-pose)
    const l = at.L_Upperarm;
    const r = at.R_Upperarm;
    const fx = l && r ? -(l.z - r.z) : 1;
    const fz = l && r ? l.x - r.x : 0;
    tripo[kind] = { scene: gltf.scene, rigged, height: box.max.y - box.min.y, ground: box.min.y, yaw: -Math.atan2(-fx, -fz) };
    for (const f of live) f.attach();
  });
}

let M: Record<string, THREE.Material> | null = null;
let glare: THREE.Texture | null = null;
function mats(): Record<string, THREE.Material> {
  if (M) return M;
  const std = (color: number, roughness = 0.92, metalness = 0): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  M = {
    cloth: std(0x242a31),
    vest: std(0x333a2d, 0.95),
    webbing: std(0x262b22, 0.95),
    pouch: std(0x2f352a, 0.95),
    helmet: std(0x31372d, 0.85),
    balaclava: std(0x14161a),
    glove: std(0x1b1c1e, 0.85),
    pad: std(0x1d1f22, 0.7),
    boot: std(0x1a1512, 0.85),
    skin: std(0x8a6a55, 0.7),
    gun: std(0x1b1c1e, 0.5, 0.4),
    wood: std(0x5a3a20, 0.7),
    patch: std(0x8f978d, 0.6),
    hostile: std(0x2e2720),
    hostile2: std(0x1c1f23),
    rig: std(0x24211c, 0.9),
    scarf: std(0x4a211a, 0.95),
    hood: std(0x4a4034, 0.95),
    hostage: std(0x3a3f45),
    lens: new THREE.MeshBasicMaterial({ color: 0xdfe8ff }),
  };
  return M;
}

function mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const box = (parent: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Mesh =>
  mesh(parent, new THREE.BoxGeometry(sx, sy, sz), mat, x, y, z);

/** Name tag above an operator's head: blue for a team-mate, red for an enemy, green for the neutral classic mode. */
export type TagTone = 'ally' | 'enemy' | 'neutral';
const TAG_COLORS: Record<TagTone, string> = { ally: '#8fd0ff', enemy: '#ff7466', neutral: '#d7ffe0' };

function callsignSprite(name: string, tone: TagTone = 'neutral'): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.font = '600 28px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(4, 10, 248, 44);
  ctx.fillStyle = TAG_COLORS[tone];
  ctx.fillRect(4, 10, 6, 44); // team colour tab
  ctx.fillText(name.toUpperCase(), 130, 33, 232);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  s.scale.set(1.05, 0.26, 1);
  s.position.y = 2.14;
  return s;
}

// ---- bone aiming: swing a bone so its length (local +Y) points at a world-space target
const _p = new THREE.Vector3();
const _c = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _grip = new THREE.Vector3();
const _guard = new THREE.Vector3();
const _elbow = new THREE.Vector3();
const _foot = new THREE.Vector3();
const _knee = new THREE.Vector3();
function aimBone(bone: THREE.Object3D | undefined, target: THREE.Vector3): void {
  if (!bone || !bone.parent) return;
  bone.updateWorldMatrix(true, false);
  _p.setFromMatrixPosition(bone.matrixWorld);
  _c.set(0, 1, 0).transformDirection(bone.matrixWorld);
  _w.copy(target).sub(_p);
  if (_w.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(_c, _w.normalize()); // world-space rotation that takes the bone onto the target
  bone.parent.getWorldQuaternion(_pq);
  bone.quaternion.premultiply(_pq.clone().invert().multiply(_q).multiply(_pq));
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

class Figure {
  readonly root = new THREE.Group();
  readonly muzzle = new THREE.Object3D();
  private readonly pivot = new THREE.Group(); // death fall happens here so yaw stays independent
  private readonly stand = new THREE.Group(); // procedural stand-in, hidden once the real model is in
  private readonly body = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly rig = new THREE.Group(); // weapon rig at hip height
  private readonly gun = new THREE.Group();
  private readonly arms: THREE.Group[] = [];
  private readonly legs: THREE.Group[] = [];
  private readonly spot: THREE.SpotLight | null = null;
  private readonly beam: THREE.Mesh | null = null;
  private readonly flare: THREE.Sprite | null = null;
  private model: THREE.Object3D | null = null;
  private modelKind: 'none' | 'soldier' | 'tripo' = 'none';
  private stepPhase = 0;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: { idle: THREE.AnimationAction; walk: THREE.AnimationAction; run: THREE.AnimationAction } | null = null;
  private bones: Record<string, THREE.Object3D> = {};
  private phase = Math.random() * 6;
  private dead = false;
  private deadT = 0;
  private rescued = false;
  private aim = 0;
  private readonly seated: boolean;
  private readonly hipY: number;

  constructor(
    private readonly kind: HumanoidKind,
    callsign?: string,
    tone: TagTone = 'neutral',
  ) {
    const m = mats();
    const { root, pivot, stand, body, head, rig, gun } = this;
    root.add(pivot);
    pivot.add(stand, rig);
    this.seated = kind === 'hostage';
    this.hipY = this.seated ? 0.5 : 0.95;
    body.position.y = this.hipY;
    stand.add(body);
    rig.position.y = this.hipY;
    const cloth = kind === 'operator' ? m.cloth! : kind === 'hostile' ? m.hostile! : m.hostage!;
    const legMat = kind === 'hostile' ? m.hostile2! : cloth;

    box(body, legMat, 0.4, 0.16, 0.22, 0, 0.02, 0);
    box(body, cloth, 0.44, 0.58, 0.24, 0, 0.33, 0);
    head.position.y = 0.69;
    body.add(head);
    if (kind === 'operator') {
      // plate carrier: plates, cummerbund, shoulder straps, webbing rows, pouches
      box(body, m.vest!, 0.36, 0.38, 0.05, 0, 0.36, -0.135);
      box(body, m.vest!, 0.36, 0.4, 0.05, 0, 0.36, 0.135);
      for (const sx of [-1, 1]) {
        box(body, m.vest!, 0.04, 0.2, 0.26, sx * 0.23, 0.26, 0);
        box(body, m.vest!, 0.07, 0.03, 0.3, sx * 0.12, 0.615, 0);
      }
      for (let k = 0; k < 3; k++) box(body, m.webbing!, 0.32, 0.022, 0.008, 0, 0.24 + k * 0.07, 0.163);
      for (let k = 0; k < 3; k++) box(body, m.pouch!, 0.085, 0.15, 0.05, -0.11 + k * 0.11, 0.25, -0.185);
      box(body, m.pouch!, 0.06, 0.14, 0.05, 0.16, 0.42, 0.175); // radio
      box(body, m.gun!, 0.008, 0.3, 0.008, 0.19, 0.62, 0.175); // antenna
      box(body, m.pouch!, 0.07, 0.1, 0.12, -0.25, 0.22, 0.02); // utility pouch
      box(body, m.webbing!, 0.46, 0.05, 0.26, 0, 0.07, 0); // belt
      box(body, m.gun!, 0.05, 0.16, 0.09, -0.24, -0.1, 0); // holster
      box(body, m.patch!, 0.26, 0.09, 0.01, 0, 0.5, 0.163); // back patch
      box(body, m.patch!, 0.14, 0.05, 0.01, 0, 0.48, -0.163); // chest patch
      // head: helmet, rails, ear pro, NVG shroud, eye pro, balaclava
      mesh(head, new THREE.SphereGeometry(0.115, 12, 10), m.balaclava!, 0, 0, 0);
      mesh(head, new THREE.SphereGeometry(0.142, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.helmet!, 0, 0.01, 0.005);
      for (const sx of [-1, 1]) {
        box(head, m.pad!, 0.035, 0.09, 0.09, sx * 0.135, -0.01, 0.01); // ear pro
        box(head, m.gun!, 0.012, 0.02, 0.12, sx * 0.142, 0.045, 0); // helmet rail
      }
      box(head, m.gun!, 0.06, 0.045, 0.03, 0, 0.085, -0.125); // NVG shroud
      box(head, m.gun!, 0.2, 0.05, 0.06, 0, 0.02, -0.1); // eye pro
      box(head, m.pouch!, 0.09, 0.06, 0.04, 0, 0.04, 0.135); // counterweight pouch
    } else if (kind === 'hostile') {
      // chest rig with rifle magazines, hood up, scarf over the lower face
      for (let k = 0; k < 4; k++) box(body, m.rig!, 0.07, 0.17, 0.045, -0.15 + k * 0.1, 0.22, -0.155);
      box(body, m.rig!, 0.46, 0.06, 0.26, 0, 0.3, 0);
      mesh(head, new THREE.SphereGeometry(0.118, 12, 10), m.hostile2!, 0, 0, 0);
      mesh(head, new THREE.SphereGeometry(0.135, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), m.hostile!, 0, 0.005, 0.02);
      box(head, m.skin!, 0.15, 0.035, 0.04, 0, 0.02, -0.1);
      box(head, m.scarf!, 0.21, 0.1, 0.21, 0, -0.085, -0.005);
      box(body, m.scarf!, 0.3, 0.05, 0.26, 0, 0.6, 0);
    } else {
      mesh(head, new THREE.SphereGeometry(0.135, 12, 10), m.hood!, 0, 0, 0);
    }

    for (const sx of [-1, 1]) {
      const a = new THREE.Group();
      a.position.set(sx * 0.28, 0.52, 0);
      body.add(a);
      box(a, cloth, 0.1, 0.56, 0.11, 0, -0.26, 0);
      box(a, this.seated ? m.skin! : m.glove!, 0.09, 0.09, 0.1, 0, -0.57, 0);
      if (!this.seated) box(a, m.pad!, 0.105, 0.1, 0.115, 0, -0.3, 0.005); // elbow pad
      this.arms.push(a);
    }
    for (const sx of [-1, 1]) {
      const l = new THREE.Group();
      l.position.set(sx * 0.11, this.hipY, 0);
      stand.add(l);
      if (this.seated) {
        const thigh = box(l, legMat, 0.15, 0.5, 0.16, 0, 0, -0.25);
        thigh.rotation.x = Math.PI / 2;
        box(l, legMat, 0.13, 0.48, 0.14, 0, -0.24, -0.48);
        box(l, m.boot!, 0.14, 0.08, 0.24, 0, -0.46, -0.52);
      } else {
        box(l, legMat, 0.15, 0.95, 0.17, 0, -0.475, 0);
        box(l, m.boot!, 0.17, 0.14, 0.29, 0, -0.88, -0.05);
        if (kind === 'operator' || sx > 0) {
          box(l, m.pad!, 0.165, 0.14, 0.06, 0, -0.47, -0.095); // knee pad
          box(l, m.webbing!, 0.165, 0.03, 0.185, 0, -0.47, 0); // its strap
        }
        if (kind === 'operator') box(l, m.pouch!, 0.06, 0.16, 0.12, sx * 0.09, -0.2, 0); // thigh pouch
      }
      this.legs.push(l);
    }

    // weapon (always present; the real model holds it with its hands)
    rig.add(gun);
    if (!this.seated) {
      gun.position.set(0.17, 0.4, -0.46); // clear of the chest: the stock sits in the shoulder pocket, not inside the torso
      const hostile = kind === 'hostile';
      box(gun, m.gun!, 0.05, 0.09, 0.34, 0, 0, 0.02); // receiver
      mesh(gun, new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8).rotateX(Math.PI / 2), m.gun!, 0, 0.015, -0.4);
      if (hostile) {
        box(gun, m.wood!, 0.05, 0.06, 0.2, 0, 0.005, -0.2); // wooden handguard
        box(gun, m.wood!, 0.045, 0.08, 0.24, 0, -0.01, 0.3); // wooden stock
        box(gun, m.gun!, 0.03, 0.15, 0.05, 0, -0.11, -0.07).rotation.x = 0.35; // curved magazine
        box(gun, m.gun!, 0.03, 0.1, 0.05, 0, -0.2, -0.11).rotation.x = 0.75;
      } else {
        box(gun, m.gun!, 0.05, 0.055, 0.26, 0, 0.01, -0.26); // handguard
        box(gun, m.gun!, 0.042, 0.1, 0.22, 0, -0.005, 0.3); // stock
        box(gun, m.gun!, 0.03, 0.14, 0.05, 0, -0.1, -0.08).rotation.x = 0.25;
        box(gun, m.gun!, 0.04, 0.045, 0.07, 0, 0.075, 0); // optic
        box(gun, m.gun!, 0.045, 0.03, 0.07, 0, 0.075, -0.26); // laser box
        box(gun, m.gun!, 0.035, 0.1, 0.045, 0, -0.08, 0.12).rotation.x = -0.3; // pistol grip
      }
      this.muzzle.position.set(0, 0.015, -0.56);
      gun.add(this.muzzle);
      if (kind === 'operator') {
        mesh(gun, new THREE.CylinderGeometry(0.018, 0.018, 0.09, 8).rotateX(Math.PI / 2), m.gun!, 0.045, 0, -0.28);
        const lens = mesh(gun, new THREE.CircleGeometry(0.016, 10), m.lens!, 0.045, 0, -0.326);
        lens.rotation.y = Math.PI;
        lens.castShadow = false;
        const spot = (this.spot = new THREE.SpotLight(0xdfe8ff, 70, 30, 0.4, 0.55, 1.8));
        spot.position.set(0.045, 0, -0.33);
        spot.target.position.set(0.045, -0.02, -10);
        gun.add(spot, spot.target);
        const beam = (this.beam = new THREE.Mesh(beamGeometry(6.5, 0.24), beamMaterial(6.5, 0xbcd0ff, 0.05)));
        beam.position.copy(spot.position);
        gun.add(beam);
        // lens glare so a teammate's light reads from the front
        glare ??= radialTexture(64, [
          [0, 'rgba(255,255,255,1)'],
          [0.25, 'rgba(210,225,255,0.5)'],
          [1, 'rgba(160,190,255,0)'],
        ]);
        const flare = (this.flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glare, color: 0xcfe0ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
        flare.scale.set(0.34, 0.34, 1);
        flare.position.set(0.045, 0, -0.34);
        gun.add(flare);
      }
    } else {
      this.muzzle.position.set(0, 0.35, -0.15);
      rig.add(this.muzzle);
    }

    if (callsign) root.add(callsignSprite(callsign, tone));
    this.attach();
    live.add(this);
  }

  /** Swap the procedural stand-in for a skinned clone of the real model. */
  /** (Re)build the figure from the best model available: the Tripo model for its role, else the Soldier. */
  attach(): void {
    const own = tripo[this.kind];
    const want = own ? 'tripo' : soldier ? 'soldier' : null;
    if (!want || want === this.modelKind) return;
    if (this.model) {
      this.pivot.remove(this.model);
      this.mixer?.stopAllAction();
      this.mixer = null;
      this.actions = null;
      this.model = null;
      this.bones = {};
    }
    this.modelKind = want;
    if (want === 'tripo') this.attachTripo(own!);
    else this.attachSoldier();
  }

  private attachTripo(a: TripoAsset): void {
    const model = a.rigged ? cloneSkinned(a.scene) : a.scene.clone(true);
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // skinned bounds do not follow the pose
      const mat = mesh.material as THREE.MeshStandardMaterial;
      // the generated SWAT kit came out light grey; pull it down to the matte black / dark navy it was asked for
      if (this.kind === 'operator') mat.color.multiplyScalar(0.2);
      mat.emissive.set(0x0c0e0d); // faint floor so the figure still reads in the dark
    });
    const holder = new THREE.Group();
    holder.add(model);
    holder.rotation.y = a.yaw;
    holder.scale.setScalar(1.78 / a.height); // ~1.78 m tall
    holder.position.y = -a.ground * holder.scale.y; // feet on y = 0
    this.pivot.add(holder);
    this.stand.visible = false;
    this.model = holder;
    model.traverse((o) => {
      if (o.name) this.bones[o.name] = o;
    });
    if (this.seated) {
      holder.position.y -= 0.33; // hips down to chair height; the legs are posed forward
      const head = this.bones.Head;
      if (head) {
        const hood = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), mats().hood!);
        hood.scale.setScalar(1 / holder.scale.y); // the bone lives in the model's 1-unit space
        hood.position.set(0, 0.06, 0);
        hood.castShadow = true;
        head.add(hood);
      }
      this.poseSeated();
    }
  }

  private attachSoldier(): void {
    const model = cloneSkinned(soldier!.scene);
    // operators keep the model's own kit, cooled down; hostiles are darkened to near-black so the two read differently
    const tint = this.kind === 'operator' ? [0.5, 0.54, 0.6] : this.kind === 'hostile' ? [0.34, 0.3, 0.27] : [0.7, 0.7, 0.74];
    const color = new THREE.Color(tint[0], tint[1], tint[2]);
    model.traverse((o) => {
      const skinned = o as THREE.SkinnedMesh;
      if (!skinned.isMesh) return;
      skinned.castShadow = true;
      skinned.receiveShadow = true;
      skinned.frustumCulled = false; // skinned bounds do not follow the animation
      const mat = (skinned.material as THREE.MeshStandardMaterial).clone();
      mat.color.multiply(color);
      if (this.kind === 'hostage') mat.roughness = 0.95;
      else mat.emissive.set(0x141715); // a faint floor so a figure in the dark still reads as a silhouette, not a hole
      skinned.material = mat;
    });
    this.pivot.add(model);
    this.stand.visible = false;
    this.model = model;
    model.traverse((o) => {
      // GLTFLoader strips the colon from "mixamorig:Hips", so match the prefix with or without it
      if (o.name) this.bones[o.name.replace(/^mixamorig:?/, '')] = o;
    });
    if (this.seated) {
      model.position.y = -0.42; // sit on the chair
      if (this.bones.Head) {
        const hood = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), mats().hood!);
        hood.position.set(0, 0.1, 0);
        hood.castShadow = true;
        this.bones.Head.add(hood);
      }
      this.poseSeated();
    } else {
      const mixer = (this.mixer = new THREE.AnimationMixer(model));
      const clip = (name: string): THREE.AnimationClip => soldier!.clips.find((c) => c.name === name) ?? soldier!.clips[0]!;
      this.actions = { idle: mixer.clipAction(clip('Idle')), walk: mixer.clipAction(clip('Walk')), run: mixer.clipAction(clip('Run')) };
      for (const a of Object.values(this.actions)) {
        a.enabled = true;
        a.setEffectiveWeight(0);
        a.play();
      }
    }
  }

  /** Hostage: no clip fits, so the rest pose is bent into a seated, hands-bound figure. */
  private poseSeated(): void {
    const b = this.bones;
    const tripoRig = this.modelKind === 'tripo';
    const bone = (t: string, m: string): THREE.Object3D | undefined => b[tripoRig ? t : m];
    this.root.updateMatrixWorld(true);
    const at = (x: number, y: number, z: number): THREE.Vector3 => this.root.localToWorld(new THREE.Vector3(x, y, z));
    const hip = 0.55;
    // the figure faces -Z, so its left side is -X
    aimBone(bone('L_Thigh', 'LeftUpLeg'), at(-0.13, hip, -0.45));
    aimBone(bone('R_Thigh', 'RightUpLeg'), at(0.13, hip, -0.45));
    aimBone(bone('L_Calf', 'LeftLeg'), at(-0.13, 0.06, -0.45));
    aimBone(bone('R_Calf', 'RightLeg'), at(0.13, 0.06, -0.45));
    aimBone(bone('Spine01', 'Spine'), at(0, hip + 0.3, this.rescued ? -0.02 : -0.16));
    aimBone(bone('Head', 'Head'), at(0, hip + 0.74, this.rescued ? -0.02 : -0.34));
    // upper arms hang down and slightly forward; wrists are bound together in front of the lap
    // (or rest on the knees once the hostage is freed)
    for (const [side, mixamo, sx] of [
      ['L', 'Left', -1],
      ['R', 'Right', 1],
    ] as const) {
      aimBone(bone(`${side}_Upperarm`, `${mixamo}Arm`), at(sx * 0.22, hip + 0.12, -0.12));
      aimBone(bone(`${side}_Forearm`, `${mixamo}ForeArm`), at(sx * (this.rescued ? 0.13 : 0.03), hip + (this.rescued ? 0.1 : 0.08), -0.36));
    }
  }

  private pose(dt: number, aiming: boolean, pitch: number): void {
    this.aim += ((aiming ? 1 : 0) - this.aim) * 0.15;
    const low = 1 - this.aim;
    // the generated rigs have short arms: hold the weapon close and level so both hands reach it and the
    // barrel points straight ahead; the Soldier rig shoulders it when aiming and lowers it at rest
    const tight = this.modelKind === 'tripo';
    this.gun.rotation.x = (tight ? -0.2 : -0.5) * low - pitch;
    this.gun.position.set(tight ? 0.1 : 0.17, tight ? 0.38 - 0.08 * low : 0.44 - 0.14 * low, tight ? -0.24 : -0.46);
    this.head.rotation.x = -pitch * 0.6;
    this.body.rotation.x = -pitch * 0.3;
    this.rig.rotation.x = -pitch * 0.3;
    this.arms[0]!.rotation.set(1.3 - 0.35 * low, 0, 0.5);
    this.arms[1]!.rotation.set(1.05 - 0.4 * low, 0, -0.22);
    void dt;
  }

  update(dt: number, speed: number, aiming: boolean, pitch = 0): void {
    if (this.dead) {
      if (this.deadT < 1) {
        this.deadT = Math.min(1, this.deadT + dt / 0.5);
        const e = 1 - (1 - this.deadT) * (1 - this.deadT);
        this.pivot.rotation.x = (Math.PI / 2) * e;
        this.pivot.position.y = 0.13 * e;
        this.arms[0]!.rotation.x = -0.4 * e;
        this.arms[1]!.rotation.x = -0.2 * e;
        this.legs[0]!.rotation.x = 0.25 * e;
        this.legs[1]!.rotation.x = -0.15 * e;
      }
      return;
    }
    if (!this.model) {
      // procedural stand-in
      if (this.seated) {
        const bow = this.rescued ? 0 : -0.55;
        this.head.rotation.x = bow;
        this.arms[0]!.rotation.set(this.rescued ? 0.5 : -0.45, 0, this.rescued ? 0.1 : -0.3);
        this.arms[1]!.rotation.set(this.rescued ? 0.5 : -0.45, 0, this.rescued ? -0.1 : 0.3);
        return;
      }
      this.pose(dt, aiming, pitch);
      const amp = Math.min(1, speed / 2.4);
      this.phase += dt * (3.5 + speed * 2.2);
      const s = Math.sin(this.phase) * 0.6 * amp;
      this.legs[0]!.rotation.x = s;
      this.legs[1]!.rotation.x = -s;
      this.body.position.y = this.hipY + Math.abs(Math.cos(this.phase)) * 0.025 * amp;
      this.rig.position.y = this.body.position.y;
      return;
    }
    if (this.seated) return; // posed once, re-posed on rescue
    // real model: blend Idle / Walk / Run by speed, then bring the hands onto the weapon
    const a = this.actions;
    if (this.mixer && a) {
      const run = smooth(2.2, 3.4, speed);
      const walk = smooth(0.15, 0.9, speed) * (1 - run);
      a.idle.setEffectiveWeight(Math.max(0, 1 - walk - run));
      a.walk.setEffectiveWeight(walk);
      a.run.setEffectiveWeight(run);
      a.walk.timeScale = Math.min(1.6, Math.max(0.6, speed / 1.5));
      a.run.timeScale = Math.min(1.5, Math.max(0.7, speed / 4.2));
      this.mixer.update(dt);
    }
    this.pose(dt, aiming, pitch);
    this.root.updateMatrixWorld(true);
    const grip = this.gun.localToWorld(_grip.set(0, -0.08, 0.06));
    const guard = this.gun.localToWorld(this.modelKind === 'tripo' ? _guard.set(0, -0.02, -0.12) : _guard.set(0, 0, -0.25));
    const b = this.bones;
    if (this.modelKind === 'tripo') {
      aimBone(b.R_Upperarm, _elbow.copy(grip).setY(grip.y - 0.14));
      aimBone(b.R_Forearm, grip);
      aimBone(b.L_Upperarm, _elbow.copy(guard).setY(guard.y - 0.12));
      aimBone(b.L_Forearm, guard);
      this.poseTripoLegs(dt, speed);
    } else {
      aimBone(b.RightArm, _elbow.copy(grip).setY(grip.y - 0.14)); // elbow low, then the forearm reaches the grip
      aimBone(b.RightForeArm, grip);
      aimBone(b.LeftArm, _elbow.copy(guard).setY(guard.y - 0.12));
      aimBone(b.LeftForeArm, guard);
    }
  }

  /** The generated figure ships as a bare T-pose rig, so its walk is driven procedurally: feet step, knees bend. */
  private poseTripoLegs(dt: number, speed: number): void {
    const b = this.bones;
    const amp = Math.min(1, speed / 2.4);
    this.stepPhase += dt * (3.5 + speed * 2.2);
    for (const [thigh, calf, sx, phase] of [
      [b.L_Thigh, b.L_Calf, -1, 0],
      [b.R_Thigh, b.R_Calf, 1, Math.PI],
    ] as const) {
      const sw = Math.sin(this.stepPhase + phase) * amp; // +1 = foot forward
      const lift = Math.max(0, Math.cos(this.stepPhase + phase)) * 0.07 * amp;
      const foot = this.root.localToWorld(_foot.set(sx * 0.11, 0.05 + lift, -0.02 - 0.26 * sw));
      const knee = this.root.localToWorld(_knee.set(sx * 0.11, 0.47 + lift * 0.5, -0.07 - 0.14 * sw));
      aimBone(thigh, knee);
      aimBone(calf, foot);
    }
  }

  setDead(): void {
    this.dead = true;
    this.mixer?.stopAllAction();
  }

  setRescued(v: boolean): void {
    if (v === this.rescued) return;
    this.rescued = v;
    if (this.model && this.seated) this.poseSeated();
  }

  setFlashlight(on: boolean): void {
    if (this.spot) this.spot.intensity = on ? 70 : 0;
    if (this.beam) this.beam.visible = on;
    if (this.flare) this.flare.visible = on;
  }
}

export function buildHumanoid(kind: HumanoidKind, callsign?: string, tone: TagTone = 'neutral'): Humanoid {
  const f = new Figure(kind, callsign, tone);
  return {
    root: f.root,
    muzzle: f.muzzle,
    setDead: () => f.setDead(),
    setRescued: (v) => f.setRescued(v),
    setFlashlight: (on) => f.setFlashlight(on),
    update: (dt, speed, aiming, pitch) => f.update(dt, speed, aiming, pitch),
  };
}
