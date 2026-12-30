// The 3D game: scene, local operator (movement, camera rig, weapon), remote entities, frame loop.
import * as THREE from 'three';
import { ENEMY_STATE, F_ADS, F_CROUCH, F_DEAD, F_FLASHLIGHT, F_RELOADING, F_SPRINT, HOSTAGE, MATCH_TIME_LIMIT_MS, PLAYER, TEAM_NAMES, TDM, WEAPON } from '../../shared/constants';
import { moveCharacter, raycastBoxes, type Body } from '../../shared/collision';
import { COMPOUND_V1, MAPS, type MapDef } from '../../shared/map';
import { MENU_SHOTS } from '../../shared/menuShots';
import { clamp, damp, dirFromYawPitch, lerp, mulberry32, wrapAngle, type Vec3 } from '../../shared/math';
import type { MissionStart, MissionState, RoomMode, RosterEntry, ServerMsg } from '../../shared/protocol';
import type { GameAudio } from '../audio/audio';
import type { Input } from '../core/input';
import { RemoteWorld, type NetClient, type Sample } from '../net/net';
import { beamGeometry, beamMaterial } from '../render/beam';
import { Fx } from '../render/fx';
import { buildHumanoid, type Humanoid, type TagTone } from '../render/humanoid';
import { buildLevel, makeMaterials, type Level } from '../render/level';
import { ExtractionBeacons, Pickups } from '../render/pickups';
import { BodycamPass } from '../render/post';
import { Viewmodel } from '../render/rifle';
import { loadHDRI } from '../render/assets';
import { applyRealSet, loadRealTextures, makeTextures, radialTexture, textureIdsOf, tintedAlbedo, type TexId } from '../render/textures';
import type { Hud, CompassMarker } from '../ui/hud';
import type { Quality, SettingsValues } from '../ui/settings';

interface Actor {
  h: Humanoid;
  crouch: number;
  /** Distance walked since the last footstep sound (remote operators). */
  stride: number;
}

const FLASH_I = 240;
const MOTES = 180;
/** Albedo gain per surface for the real texture sets (1 = as scanned). */
const GAIN: Partial<Record<TexId, number>> = { tile: 1.8, wood: 2.4, crate: 2.4, boards: 2.6 };
/** Distances (m) of the haze billboards along the beam. */
const HAZE_D = [1, 1.8, 2.8, 4, 5.5, 7.5, 10];
const SENS = 0.0031;
/** Graphics presets: resolution scale and weapon-light shadow map size (0 = no dynamic shadows). */
const QUALITY: Record<Quality, { scale: number; shadow: number }> = {
  low: { scale: 0.6, shadow: 0 },
  medium: { scale: 0.8, shadow: 512 },
  high: { scale: 1, shadow: 1024 },
};
/** The menu backdrop renders at half rate: a slow camera move does not need 60 fps. */
const MENU_FRAME_MS = 1000 / 31;
const marks: CompassMarker[] = [];
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const S: Sample = { ts: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, a: 0, b: 0, kills: 0, deaths: 0, team: 0 };

function cookieTexture(): THREE.CanvasTexture {
  // weapon-light beam profile: a crisp central hotspot, then a wide, dim spill with one faint reflector ring
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.1, '#ffffff');
  g.addColorStop(0.16, '#d6d6d6');
  g.addColorStop(0.2, '#727272');
  g.addColorStop(0.3, '#5c5c5c');
  g.addColorStop(0.36, '#6c6c6c');
  g.addColorStop(0.42, '#4a4a4a');
  g.addColorStop(0.75, '#1c1c1c');
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(78, 1, 0.05, 70);
  map: MapDef;
  private readonly mats: Record<string, THREE.Material>;
  private readonly ambient = new THREE.AmbientLight(0x8a98a8, 0.012);
  private readonly body: Body = { x: 0, y: 0, z: 0, vy: 0, grounded: true };
  /** Smoothed floor height of the camera (stair treads are 0.2 m steps; the view glides over them). */
  private groundY = 0;
  mode: 'lobby' | 'countdown' | 'match' | 'results' = 'lobby';
  roomCode = '-----';
  opCount = 1;
  // local operator
  readonly pos = new THREE.Vector3(0, 0, 12.6);
  yaw = 0;
  pitch = 0;
  hp = 100;
  dead = false;
  ammo: number = WEAPON.mag;
  reserve: number = WEAPON.reserve;
  flashlightOn = true;
  readonly remote = new RemoteWorld();
  private readonly view = new Viewmodel();
  private readonly post = new BodycamPass();
  private level: Level;
  private readonly fx: Fx;
  private readonly pickups = new Pickups(this.scene);
  private readonly beacons = new ExtractionBeacons(this.scene);
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly spot: THREE.SpotLight;
  private readonly shaft: THREE.Mesh;
  private readonly core: THREE.Mesh;
  private readonly haze: THREE.Sprite[] = [];
  private readonly motes: THREE.Points;
  private readonly motePos: Float32Array;
  private readonly moteCol: Float32Array;
  private readonly moteBase: Float32Array;
  private readonly pool: THREE.PointLight[] = [];
  private readonly ops = new Map<number, Actor>();
  private readonly enemies = new Map<number, Actor>();
  private hostage: Humanoid | null = null;
  /** Everybody in the match (humans and bots) by id. */
  private readonly roster = new Map<number, RosterEntry>();
  /** Mode of the room this match belongs to (decides teams, name-tag colours and the HUD). */
  roomMode: RoomMode = 'classic';
  myTeam = 0;
  private scoreboard = false;
  private scoreAcc = 0;
  private readonly vel = new THREE.Vector3();
  private readonly beamDir = new THREE.Vector3(0, 0, -1);
  private crouch = false;
  private sprint = false;
  private adsT = 0;
  private eyeY: number = PLAYER.eye;
  private stride = 0;
  private sprintCam = 0;
  private moveAmt = 0;
  private speed = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private shake = 0;
  private hurt = 0;
  private exposure = 1;
  private aeKick = 0;
  private exert = 0;
  private prevYaw = 0;
  private prevPitch = 0;
  private prevLookTime = 0;
  private viewNx = 0;
  private viewNy = 0;
  private readonly turnVel = new THREE.Vector2();
  private flashI = 1;
  private fireCd = 0;
  private fireId = 0;
  private stateAcc = 0;
  private stateSeq = 0;
  private respawnAt = 0;
  private wasReloading = false;
  private reloadStage = 0;
  private statusAcc = 0;
  /** Debug/automation: stop sending state and ignore input, so a test can park the camera anywhere. */
  debugFreeze = false;
  // radio / match bookkeeping
  private matchStartAt = 0;
  private warned2 = false;
  private warned1 = false;
  private saidContact = false;
  private saidClear = false;
  private saidLocate = false;
  private saidExtract = false;
  /** Campaign mission of the running match (null in ordinary matches) and its latest server state. */
  mission: MissionStart | null = null;
  missionState: MissionState | null = null;
  // menu backdrop: a lit operator standing in the level, a slow dolly around them
  private menuOp: Humanoid | null = null;
  private readonly menuKey = new THREE.SpotLight(0xffb870, 0, 16, 0.5, 0.9, 1.5);
  private readonly menuRim = new THREE.PointLight(0x7fb0ff, 0, 9, 1.7);
  private menuT = 0;
  private lastFrameAt = 0;
  private readonly reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  /** Look sensitivity multiplier (settings). */
  sensitivity = 1;
  private quality: Quality = 'high';
  private assetLoads: Promise<unknown>[] = [];
  private assetsSettled = true;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly net: NetClient,
    private readonly input: Input,
    private readonly audio: GameAudio,
    private readonly hud: Hud,
    initialMap = 'compound_v1',
  ) {
    this.map = MAPS[initialMap] ?? COMPOUND_V1;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, input.isTouch ? 1 : 1.5));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; // applied by the bodycam pass (it renders to the screen)
    r.autoClear = false;
    r.setClearColor(0x000000, 1);

    this.scene.background = new THREE.Color(0x000000);
    this.scene.fog = new THREE.FogExp2(0x000000, 0.042);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.ambient);
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 12, 2);
      this.scene.add(l);
      this.pool.push(l);
    }

    // operator's weapon light: the one shadow-casting light in the scene
    const spot = (this.spot = new THREE.SpotLight(0xedf3ef, FLASH_I, 42, 0.56, 0.35, 1.4)); // neutral-cool white, not warm
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.camera.near = 0.2;
    spot.shadow.camera.far = 42;
    spot.shadow.bias = -0.0005;
    spot.shadow.normalBias = 0.02;
    spot.map = cookieTexture();
    this.scene.add(spot, spot.target);
    // menu backdrop lights: a warm key from the camera's left, a cool rim from behind the operator
    this.menuKey.castShadow = false;
    this.scene.add(this.menuKey, this.menuKey.target, this.menuRim);

    // volumetric haze: a faint light shaft ahead of the muzzle, plus dust motes that only show inside the beam
    this.shaft = new THREE.Mesh(beamGeometry(10, 0.2, 32), beamMaterial(10, 0xbcd0ff, 0.11)); // wide spill haze
    this.shaft.frustumCulled = false;
    this.shaft.renderOrder = 5;
    this.scene.add(this.shaft);
    this.core = new THREE.Mesh(beamGeometry(6, 0.075, 24), beamMaterial(6, 0xd4e2ff, 0.2)); // tighter, brighter hotspot shaft
    this.core.frustumCulled = false;
    this.core.renderOrder = 6;
    this.scene.add(this.core);
    // camera-facing haze along the beam: seen from behind the light (first person) the cone mesh is edge-on,
    // so a few soft billboards are what actually make the shaft visible down a dark corridor
    const hazeTex = radialTexture(64, [
      [0, 'rgba(255,255,255,0.9)'],
      [0.35, 'rgba(255,255,255,0.35)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    for (let i = 0; i < HAZE_D.length; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: hazeTex, color: 0xc8d8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      sp.visible = false;
      sp.renderOrder = 4;
      this.scene.add(sp);
      this.haze.push(sp);
    }
    this.motePos = new Float32Array(MOTES * 3);
    this.moteCol = new Float32Array(MOTES * 3);
    this.moteBase = new Float32Array(MOTES * 4);
    const rnd = mulberry32(99);
    for (let i = 0; i < MOTES; i++) {
      this.moteBase[i * 4] = rnd() * 6 - 3;
      this.moteBase[i * 4 + 1] = 0.1 + rnd() * 2.6;
      this.moteBase[i * 4 + 2] = rnd() * 6 - 3;
      this.moteBase[i * 4 + 3] = 0.35 + rnd() * 0.65;
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(this.motePos, 3));
    mg.setAttribute('color', new THREE.BufferAttribute(this.moteCol, 3));
    this.motes = new THREE.Points(
      mg,
      new THREE.PointsMaterial({
        size: 0.028,
        map: radialTexture(32, [
          [0, 'rgba(255,255,255,1)'],
          [0.5, 'rgba(255,255,255,0.4)'],
          [1, 'rgba(255,255,255,0)'],
        ]),
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);

    const tex = makeTextures();
    const mats = (this.mats = makeMaterials(tex));
    this.level = buildLevel(this.map, mats, { isTouch: input.isTouch });
    this.loadRealAssets(mats);
    this.scene.add(this.level.group);
    this.applyTheme();
    this.fx = new Fx(this.scene);

    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: true });
    this.view.root.visible = false;
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.bindNet();
    this.audio.setMap(this.map);
  }

  /**
   * Swap the procedural stand-ins for real assets as they arrive. Everything is optional: if a file is
   * missing the procedural surfaces stay, so the first frame is never black and nothing blocks start-up.
   */
  private loadRealAssets(mats: Record<string, THREE.Material>): void {
    // only the scanned sets this map's surfaces use are downloaded (cached for the session)
    const textures = loadRealTextures(textureIdsOf(this.map)).then((sets) => {
      for (const [id, set] of Object.entries(sets) as [TexId, NonNullable<(typeof sets)[TexId]>][]) {
        const mat = mats[id];
        if (!mat) continue;
        applyRealSet(mat as THREE.MeshStandardMaterial, set);
        // the scanned tile and plank sets are very dark: lift the albedo so they still read under a weapon light
        const gain = GAIN[id];
        if (gain) (mat as THREE.MeshStandardMaterial).color.setScalar(gain);
      }
      // warehouse containers: same scanned corrugation, re-tinted rust red (the scan is green paint)
      const red = mats.containerRed as THREE.MeshStandardMaterial | undefined;
      if (red && sets.corrugated) {
        red.map = tintedAlbedo(sets.corrugated.map, 0.6, 0.26, 0.16);
        red.needsUpdate = true;
      }
      // the wall cladding shares the scanned corrugation, just darker
      // the scan is green paint: wall cladding and truck bodies get neutral, darker re-tints of it
      const corr = mats.corrugated as THREE.MeshStandardMaterial | undefined;
      for (const [key, r, g, b] of [['cladding', 0.3, 0.31, 0.33], ['cargo', 0.5, 0.5, 0.47]] as const) {
        const m = mats[key] as THREE.MeshStandardMaterial | undefined;
        if (!m || !corr || !sets.corrugated) continue;
        m.map = tintedAlbedo(sets.corrugated.map, r, g, b);
        m.normalMap = corr.normalMap;
        m.roughnessMap = corr.roughnessMap;
        m.metalnessMap = corr.metalnessMap;
        m.aoMap = corr.aoMap;
        m.color.setScalar(1);
        m.needsUpdate = true;
      }
    });
    const hdri = loadHDRI('hdri/abandoned_tiled_room_1k.hdr').then((tex) => {
      if (!tex) return;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const env = pmrem.fromEquirectangular(tex).texture;
      tex.dispose();
      pmrem.dispose();
      this.scene.environment = env;
      this.scene.environmentIntensity = this.map.theme.env; // enough for speculars on metal and wet tile, corners stay dark
      this.view.scene.environment = env;
      this.view.scene.environmentIntensity = 0.9;
    });
    // the loading screen waits for these (and for nothing else)
    const loads = [textures, hdri];
    this.assetLoads = loads;
    this.assetsSettled = false;
    void Promise.allSettled(loads).then(() => {
      if (this.assetLoads === loads) this.assetsSettled = true;
    });
  }

  /** True once the current level's textures and reflections are in. */
  assetsReady(): boolean {
    return this.assetsSettled;
  }

  /** Resolves when the current level's assets have finished loading (or failed). */
  async whenReady(): Promise<void> {
    await Promise.allSettled(this.assetLoads);
  }

  /** Push the player's settings into the renderer and the look code. */
  applySettings(v: SettingsValues): void {
    this.sensitivity = v.sensitivity;
    this.quality = v.quality;
    this.applyQuality();
  }

  /** Resolution scale and shadow detail for the current quality preset (the menu backdrop renders lighter). */
  private applyQuality(): void {
    const q = QUALITY[this.quality];
    const base = Math.min(window.devicePixelRatio || 1, this.input.isTouch ? 1 : 1.5);
    const ratio = Math.max(0.5, base * q.scale * (this.mode === 'lobby' ? 0.75 : 1));
    if (Math.abs(ratio - this.renderer.getPixelRatio()) > 0.01) {
      this.renderer.setPixelRatio(ratio);
      this.resize();
    }
    const spot = this.spot;
    spot.castShadow = q.shadow > 0;
    if (q.shadow > 0 && spot.shadow.mapSize.x !== q.shadow) {
      spot.shadow.mapSize.set(q.shadow, q.shadow);
      spot.shadow.map?.dispose();
      spot.shadow.map = null;
    }
  }

  private applyTheme(): void {
    const t = this.map.theme;
    this.scene.fog = new THREE.FogExp2(t.fogColor, t.fog);
    this.scene.background = new THREE.Color(t.fogColor);
    this.ambient.color.set(t.ambientColor);
    this.ambient.intensity = t.ambient;
    this.scene.environmentIntensity = t.env;
    this.camera.far = t.far;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Switch the level: the old one is torn down (geometries, textures, sky, shadow map) and the new map
   * is built from its MapDef. Returns false when the id is unknown or already loaded.
   */
  setMap(id: string): boolean {
    const def = MAPS[id];
    if (!def || def === this.map) return false;
    this.map = def;
    this.level.dispose();
    this.level = buildLevel(def, this.mats, { isTouch: this.input.isTouch });
    this.scene.add(this.level.group);
    this.loadRealAssets(this.mats);
    this.applyTheme();
    this.fx.clear();
    const sp = def.spawns[0]!;
    this.pos.set(sp.pos[0], sp.pos[1], sp.pos[2]);
    this.groundY = sp.pos[1];
    this.yaw = sp.yaw;
    this.pitch = 0;
    return true;
  }

  /** Put the local operator on a spot (spawn, respawn, server correction). */
  private place(p: Vec3, yaw?: number): void {
    this.pos.set(p[0], p[1], p[2]);
    this.groundY = p[1];
    this.body.x = p[0];
    this.body.y = p[1];
    this.body.z = p[2];
    this.body.vy = 0;
    this.body.grounded = true;
    this.vel.set(0, 0, 0);
    if (yaw !== undefined) this.yaw = yaw;
    this.pitch = 0;
  }

  // ------------------------------------------------------------------ net
  private bindNet(): void {
    const net = this.net;
    net.on('match_start', (m) => this.startMatch(m));
    net.on('snapshot', (m) => this.remote.ingest(m));
    net.on('shot', (m) => this.onShot(m));
    net.on('enemy_shot', (m) => {
      const e = this.enemies.get(m.eid);
      if (e) e.h.muzzle.getWorldPosition(tmpA);
      else tmpA.set(m.o[0], m.o[1], m.o[2]);
      tmpB.set(m.d[0], m.d[1], m.d[2]);
      this.fx.flash(tmpA, tmpB);
      this.fx.smoke(tmpA, tmpB, 1);
      // a hit streak stops short of the camera so it does not smear across the whole frame
      const reach = m.hit !== null ? Math.max(2, Math.hypot(this.pos.x - m.o[0], this.pos.z - m.o[2]) - 1.5) : 12;
      this.fx.tracer(tmpA, tmpC.copy(tmpA).addScaledVector(tmpB, reach));
      this.audio.enemyShot(m.o[0], m.o[2]);
    });
    net.on('damage', (m) => {
      if (m.target !== net.pid || m.amount <= 0) return; // a 0-damage hit (e.g. ENEMY_DAMAGE_SCALE=0) is not a hit
      this.hurt = 1;
      this.shake = Math.min(1, this.shake + 0.6);
      this.audio.damage();
      if (m.dir) {
        const ang = Math.atan2(-m.dir[0], -m.dir[2]) - this.yaw; // attacker bearing relative to view
        this.hud.damageFrom(wrapAngle(ang));
      }
    });
    net.on('kill', (m) => {
      const esc = (t: string): string => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
      // team-mates are blue, the other team red; hostiles keep the plain label
      const tag = (id: number, fallback: string): string => {
        const r = this.roster.get(id);
        if (!r) return fallback;
        const cls = this.roomMode === 'tdm' ? (r.team === this.myTeam ? 'ally' : 'enemy') : 'ally';
        return `<span class="${cls}">${esc(r.username.toUpperCase())}</span>`;
      };
      const killer = m.killerKind === 'enemy' ? 'HOSTILE' : tag(m.killer, 'OPERATOR');
      const victim = m.victimKind === 'enemy' ? `HOSTILE-${String(m.victim).padStart(2, '0')}` : tag(m.victim, 'OPERATOR');
      this.hud.feed(`<b>${killer}</b> ▸ ${victim}${m.headshot ? ' ◎' : ''}`);
      if (m.victimKind === 'enemy' && m.killer === net.pid) this.audio.hit(true, m.headshot);
      else if (m.victim === net.pid && m.killerKind === 'player') this.audio.hit(true, m.headshot); // you dropped an operator
    });
    net.on('roster', (m) => this.setRoster(m.players));
    net.on('player_event', (m) => {
      if (m.id !== net.pid) return;
      if (m.ev === 'down') {
        this.dead = true;
        this.respawnAt = Date.now() + (m.ms ?? PLAYER.respawnMs);
        this.view.cancelReload();
        this.audio.death();
      } else if (m.ev === 'respawn' && m.pos) {
        this.dead = false;
        this.place(m.pos);
        this.hurt = 0;
      }
    });
    net.on('hostage', (m) => {
      if (this.mission) return; // a mission is sequential: its tracker drives the objective line and the chatter
      if (m.state === 'securing') this.hud.setObjective('SECURING HOSTAGE…');
      else if (m.state === 'rescued') {
        this.hud.setObjective('HOSTAGE SECURED', 'done');
        this.audio.click('secure');
        this.audio.radio('secured');
      } else this.hud.setObjective('LOCATE & SECURE HOSTAGE');
    });
    net.on('pickup', (m) => {
      this.pickups.take(m.id);
      if (m.by !== net.pid) return;
      const heal = this.mission?.pickups[m.id]?.heal ?? 50;
      this.hud.heal();
      this.hud.feed(`<b>MEDKIT</b> ▸ +${heal} HP`);
      this.audio.click('secure');
    });
    net.on('correct', (m) => {
      // keep the vertical velocity so a correction mid-fall does not snap the operator to the floor
      const vy = this.body.vy;
      const grounded = this.body.grounded;
      this.place(m.p);
      this.body.vy = vy;
      this.body.grounded = grounded;
    });
  }

  private onShot(m: Extract<ServerMsg, { t: 'shot' }>): void {
    const mine = m.by === this.net.pid;
    const hitP = m.hit.p;
    if (hitP) {
      // find the surface normal for the bullet hole
      const wh = raycastBoxes(m.o, m.d, this.map.colliders, 120);
      if (wh && m.hit.k === 'world') this.fx.decal(tmpA.set(hitP[0], hitP[1], hitP[2]), tmpB.set(wh.n[0], wh.n[1], wh.n[2]));
      else if (m.hit.k === 'enemy') this.fx.tracer(tmpA.set(m.o[0], m.o[1] - 0.12, m.o[2]), tmpB.set(hitP[0], hitP[1], hitP[2]));
    }
    if (mine) {
      if (m.hit.k === 'enemy') {
        this.hud.hitmarker(m.kill);
        if (!m.kill) this.audio.hit(false);
      }
      return;
    }
    const op = this.ops.get(m.by);
    if (op) op.h.muzzle.getWorldPosition(tmpA);
    else tmpA.set(m.o[0], m.o[1] - 0.15, m.o[2]);
    tmpB.set(m.d[0], m.d[1], m.d[2]);
    this.fx.flash(tmpA, tmpB);
    this.fx.smoke(tmpA, tmpB, 1);
    if (hitP) this.fx.tracer(tmpA, tmpC.set(hitP[0], hitP[1], hitP[2]));
    this.audio.shot(false, m.o[0], m.o[2]);
  }

  // ------------------------------------------------------------------ match lifecycle
  private clearEntities(): void {
    for (const a of this.ops.values()) this.scene.remove(a.h.root);
    for (const a of this.enemies.values()) this.scene.remove(a.h.root);
    if (this.hostage) this.scene.remove(this.hostage.root);
    this.ops.clear();
    this.enemies.clear();
    this.hostage = null;
  }

  /** Drop everything that belongs to a campaign mission (pickups, beacons, tracker). */
  private clearMission(): void {
    this.mission = null;
    this.missionState = null;
    this.saidExtract = false;
    this.pickups.clear();
    this.beacons.clear();
    this.hud.setMission(null);
    this.hud.setTarget('');
  }

  /** Server mission tracker: four times a second, and on every objective change. */
  setMissionState(st: MissionState): void {
    const prev = this.missionState;
    this.missionState = st;
    this.hud.setMission(st, this.mission?.opName ?? '');
    if (!prev || prev.stage !== st.stage) {
      if (st.stage === 1) this.audio.objective('clear');
      else if (st.stage === 2) {
        this.beacons.show(true);
        this.audio.click('secure');
        this.audio.objective('secured');
      }
    }
    // arriving at an extraction point (and leaving it again) is worth a radio line
    if (st.extractProgress > 0 && !this.saidExtract) {
      this.saidExtract = true;
      this.audio.objective('extract');
    } else if (st.extractProgress <= 0) this.saidExtract = false;
  }

  /** Show the spawn view while the room counts down. */
  setCountdown(n: number): void {
    this.mode = 'countdown';
    this.audio.stopRadio();
    this.audio.setScene(this.map.name);
    this.clearMission();
    this.clearEntities();
    this.view.root.visible = false;
    const sp = this.map.spawns[0]!;
    this.place([sp.pos[0], sp.pos[1], sp.pos[2]], sp.yaw);
    this.hud.countdown(n);
    this.applyQuality();
  }

  private addOperator(id: number, pos: Vec3, yaw: number): void {
    const r = this.roster.get(id);
    // classic keeps the neutral green tag; co-op is all team-mates; team deathmatch tells the teams apart
    const tone: TagTone = this.roomMode === 'tdm' ? (r && r.team !== this.myTeam ? 'enemy' : 'ally') : this.roomMode === 'coop' ? 'ally' : 'neutral';
    const h = buildHumanoid('operator', r?.username ?? 'OPERATOR', tone);
    h.root.position.set(pos[0], pos[1], pos[2]);
    h.root.rotation.y = yaw;
    this.scene.add(h.root);
    this.ops.set(id, { h, crouch: 0, stride: 0 });
  }

  /** The match roster changed (somebody joined or left mid-match): add, remove and relabel the remote operators. */
  private setRoster(list: RosterEntry[]): void {
    const keep = new Set(list.map((p) => p.id));
    for (const [id, a] of this.ops) {
      if (keep.has(id)) continue;
      this.scene.remove(a.h.root);
      this.ops.delete(id);
    }
    for (const p of list) {
      const prev = this.roster.get(p.id);
      this.roster.set(p.id, p);
      if (p.id === this.net.pid) {
        this.myTeam = p.team;
        continue;
      }
      if (this.ops.has(p.id) && prev && prev.team === p.team) continue;
      const old = this.ops.get(p.id);
      if (old) this.scene.remove(old.h.root);
      const last = this.remote.players.get(p.id)?.samples.at(-1);
      this.addOperator(p.id, last ? [last.x, last.y, last.z] : [this.pos.x + 1, this.pos.y, this.pos.z], last?.yaw ?? 0);
    }
  }

  private startMatch(m: Extract<ServerMsg, { t: 'match_start' }>): void {
    this.setMap(m.map); // the server decides the map: every client builds the same level
    this.clearMission();
    this.clearEntities();
    this.remote.clear();
    this.roster.clear();
    for (const p of m.players) this.roster.set(p.id, { id: p.id, username: p.username, team: p.team, bot: p.bot });
    this.myTeam = this.roster.get(this.net.pid)?.team ?? 0;
    for (const p of m.players) {
      if (p.id === this.net.pid) {
        this.place(p.pos, p.yaw);
        continue;
      }
      this.addOperator(p.id, p.pos, p.yaw);
    }
    for (const e of m.enemies) {
      const h = buildHumanoid('hostile');
      h.root.position.set(e.pos[0], e.pos[1], e.pos[2]);
      h.root.rotation.y = e.yaw;
      this.scene.add(h.root);
      this.enemies.set(e.id, { h, crouch: 0, stride: 0 });
    }
    if (m.hostage) {
      const hs = buildHumanoid('hostage');
      hs.root.position.set(m.hostage.pos[0], m.hostage.pos[1], m.hostage.pos[2]);
      hs.root.rotation.y = m.hostage.yaw;
      this.scene.add(hs.root);
      this.hostage = hs;
    }
    this.mission = m.mission ?? null;
    if (this.mission) {
      this.pickups.set(this.mission.pickups);
      this.beacons.set(this.mission.extraction);
    }

    this.matchStartAt = m.serverTime;
    this.warned2 = this.warned1 = this.saidContact = this.saidClear = this.saidLocate = false;
    this.audio.setScene(this.map.name);
    this.audio.missionStart({ mapId: this.map.name, ...(this.roomMode === 'classic' ? {} : { mode: this.roomMode }) });

    this.crouch = false;
    this.dead = false;
    this.hp = PLAYER.maxHp;
    this.ammo = WEAPON.mag;
    this.reserve = WEAPON.reserve;
    this.hurt = 0;
    this.recoilPitch = this.recoilYaw = 0;
    this.mode = 'match';
    this.applyQuality();
    this.view.root.visible = true;
    this.opCount = m.players.filter((p) => !p.bot).length;
    this.scoreboard = false;
    this.scoreAcc = 0;
    this.hud.countdown(null);
    this.hud.setMatchBar(null);
    this.hud.showScoreboard(false);
    this.hud.setObjective(this.roomMode === 'tdm' ? `TEAM DEATHMATCH · FIRST TO ${TDM.killLimit}` : (this.mission?.objectives[0] ?? 'LOCATE & SECURE HOSTAGE'));
    this.hud.setRoom(this.roomCode, this.opCount);
    this.hud.down(null);
  }

  /** `won` is from this client's point of view (the winning team in team deathmatch). */
  endMatch(result: 'success' | 'failed', won = result === 'success'): void {
    this.mode = 'results';
    this.beacons.show(false);
    this.hud.setMatchBar(null);
    this.hud.showScoreboard(false);
    this.scoreboard = false;
    if (this.roomMode === 'tdm') this.hud.setObjective(won ? 'VICTORY' : 'DEFEAT', won ? 'done' : 'fail');
    else this.hud.setObjective(result === 'success' ? (this.mission ? 'MISSION COMPLETE' : 'HOSTAGE SECURED') : 'MISSION FAILED', result === 'success' ? 'done' : 'fail');
    this.hud.prompt(null);
    this.audio.stinger(won ? 'success' : 'failed');
    this.audio.radio(this.roomMode === 'tdm' ? (won ? 'victory' : 'defeat') : result === 'success' ? 'complete' : 'failed');
    this.audio.setScene('menu');
  }

  /** Show / hide the live scoreboard (hold Tab, or the SCORES button on touch devices). */
  setScoreboard(v: boolean): void {
    if (v === this.scoreboard) return;
    this.scoreboard = v;
    this.hud.showScoreboard(v);
    this.scoreAcc = 1;
  }

  private clock(ms: number): string {
    const secs = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  }

  /** Live scoreboard: every operator with kills / deaths, grouped by team in team deathmatch. */
  scoreboardHtml(): string {
    const esc = (t: string): string => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const rows = [...this.roster.values()].map((r) => {
      const s = this.remote.players.get(r.id)?.samples.at(-1);
      return { r, k: s?.kills ?? 0, d: s?.deaths ?? 0, dead: s ? (s.a & F_DEAD) !== 0 : false };
    });
    const row = (x: (typeof rows)[number]): string =>
      `<tr class="${x.r.id === this.net.pid ? 'me' : ''}${x.dead ? ' dead' : ''}"><td class="name">${esc(x.r.username.toUpperCase())}${x.r.id === this.net.pid ? ' ◂' : ''}</td><td>${x.k}</td><td>${x.d}</td></tr>`;
    const table = (title: string, cls: string, list: (typeof rows)[number][]): string =>
      `<table class="${cls}"><thead><tr><th>${title}</th><th>K</th><th>D</th></tr></thead><tbody>${list.sort((a, b) => b.k - a.k || a.d - b.d).map(row).join('')}</tbody></table>`;
    const sc = this.remote.scores;
    if (this.roomMode === 'tdm') {
      const head = `<div class="sb-score"><span class="blue">${TEAM_NAMES[0]} <b>${sc ? sc[0] : 0}</b></span><span class="sb-time">${this.clock(this.remote.timeLeftMs)}</span><span class="red"><b>${sc ? sc[1] : 0}</b> ${TEAM_NAMES[1]}</span></div>`;
      return `${head}<div class="sb-cols">${table(`${TEAM_NAMES[0]} TEAM`, 'blue', rows.filter((x) => x.r.team === 0))}${table(`${TEAM_NAMES[1]} TEAM`, 'red', rows.filter((x) => x.r.team === 1))}</div><div class="sb-foot">FIRST TO ${TDM.killLimit} KILLS · BOTS ARE MARKED [BOT]</div>`;
    }
    const hostiles = [...this.remote.enemies.values()].filter((t) => t.samples.at(-1)?.a !== ENEMY_STATE.DEAD).length;
    const foot = this.mission ? `<div class="sb-foot">${this.clock(this.missionState?.timeLeftMs ?? this.remote.timeLeftMs)} · ${hostiles} HOSTILE${hostiles === 1 ? '' : 'S'} LEFT</div>` : '';
    return `${table(this.roomMode === 'coop' ? 'RESCUE TEAM' : 'OPERATORS', 'blue', rows)}${foot}`;
  }


  toLobby(): void {
    this.mode = 'lobby';
    this.audio.setScene('menu');
    this.clearMission();
    this.clearEntities();
    this.roster.clear();
    this.hud.setMatchBar(null);
    this.hud.showScoreboard(false);
    this.scoreboard = false;
    this.view.root.visible = false;
    this.hud.countdown(null);
    this.applyQuality();
  }

  resize(): void {
    const c = this.renderer.domElement;
    const w = Math.max(1, c.clientWidth);
    const h = Math.max(1, c.clientHeight);
    this.renderer.setSize(w, h, false);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.rt.setSize(size.x, size.y);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.view.resize(w / h);
  }

  // ------------------------------------------------------------------ local operator
  private fire(): void {
    const spread = lerp(WEAPON.spreadHip + WEAPON.spreadMove * this.moveAmt, WEAPON.spreadAds, this.adsT);
    // shots go where the camera (and so the crosshair) actually points, body sway included
    const yaw = this.yaw + this.recoilYaw + this.viewNx + (Math.random() - 0.5) * 2 * spread;
    const pitch = this.pitch + this.recoilPitch + this.viewNy + (Math.random() - 0.5) * 2 * spread;
    const d = dirFromYawPitch(yaw, pitch);
    const o: Vec3 = [this.pos.x, this.groundY + this.eyeY, this.pos.z];
    this.net.send({ t: 'fire', id: ++this.fireId, o, d });
    this.ammo = Math.max(0, this.ammo - 1);
    this.view.kick();
    this.view.muzzleFlash();
    this.audio.shot(true);
    if (this.ammo === 0) this.audio.emptyMag();
    const fwd = tmpA.set(d[0], d[1], d[2]);
    const right = tmpB.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    // world-space flash + smoke at the real muzzle: the viewmodel lives in camera space, so lift its muzzle anchor into the world
    const muzzle = this.view.muzzleCameraSpace(tmpC).applyMatrix4(this.camera.matrixWorld);
    this.fx.flash(muzzle, fwd);
    this.fx.smoke(muzzle, fwd, 2);
    this.fx.shell(
      tmpC.copy(this.camera.position).addScaledVector(fwd, 0.35).addScaledVector(right, 0.14).setY(this.eyeY - 0.1),
      new THREE.Vector3().copy(right).multiplyScalar(2 + Math.random()).addScaledVector(fwd, Math.random() * 0.6).setY(1.4 + Math.random()),
      this.pos.y,
    );
    this.recoilPitch += 0.011 * (1 - 0.35 * this.adsT);
    this.recoilYaw += (Math.random() - 0.5) * 0.007;
    this.shake = Math.min(1, this.shake + 0.22);
    this.aeKick = 1; // the sensor has to catch up with the flash
  }

  private updateMatch(dt: number, time: number): void {
    const inp = this.input;
    const map = this.map;
    const me = this.remote.me;
    this.hp = me.hp;

    // look
    const sens = SENS * this.sensitivity * (1 - 0.35 * this.adsT);
    this.yaw = wrapAngle(this.yaw - inp.dx * sens);
    this.pitch = clamp(this.pitch - inp.dy * sens, -1.45, 1.45);
    // smoothed turn rate, in screen widths per second (drives the shutter blur)
    const half = (this.camera.fov * Math.PI) / 360;
    const fovV = 2 * half;
    const fovH = 2 * Math.atan(Math.tan(half) * this.camera.aspect);
    const dyaw = wrapAngle(this.yaw - this.prevYaw);
    const dpitch = this.pitch - this.prevPitch;
    const span = Math.max(time - this.prevLookTime, 1e-3); // real elapsed time, so a slow frame is not read as a flick
    this.prevYaw = this.yaw;
    this.prevPitch = this.pitch;
    this.prevLookTime = time;
    if (Math.abs(dyaw) > 0.45 || Math.abs(dpitch) > 0.35) this.turnVel.set(0, 0); // respawn / teleport / lock loss: a snap is not a turn
    else {
      const k = damp(28, dt);
      this.turnVel.x += (dyaw / span / fovH - this.turnVel.x) * k;
      this.turnVel.y += (dpitch / span / fovV - this.turnVel.y) * k;
    }

    // move
    const reloading = me.reload > 0;
    const wantAds = inp.mouseDown(2) && !reloading && !this.dead;
    if (this.debugFreeze) {
      this.speed = 0;
    } else if (!this.dead) {
      if (inp.hit('KeyC') || inp.hit('ControlLeft')) this.crouch = !this.crouch;
      const f = (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0);
      const s = (inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0);
      const moving = f !== 0 || s !== 0;
      this.sprint = moving && f > 0 && (inp.down('ShiftLeft') || inp.down('ShiftRight')) && !this.crouch && !wantAds;
      const speed = this.crouch ? PLAYER.crouch : this.sprint ? PLAYER.sprint : PLAYER.walk * (wantAds ? 0.6 : 1);
      let wx = -Math.sin(this.yaw) * f + Math.cos(this.yaw) * s;
      let wz = -Math.cos(this.yaw) * f - Math.sin(this.yaw) * s;
      const len = Math.hypot(wx, wz);
      if (len > 0) {
        wx /= len;
        wz /= len;
      }
      const k = damp(moving ? 24 : 28, dt);
      this.vel.x += (wx * speed - this.vel.x) * k;
      this.vel.z += (wz * speed - this.vel.z) * k;
      // walls, floors, stairs: one shared character controller (the server validates with the same code)
      const b = this.body;
      b.x = this.pos.x;
      b.y = this.pos.y;
      b.z = this.pos.z;
      moveCharacter(b, this.vel.x * dt, this.vel.z * dt, dt, PLAYER.radius, PLAYER.height, map.colliders, map.bounds);
      const moved = Math.hypot(b.x - this.pos.x, b.z - this.pos.z);
      this.pos.set(b.x, b.y, b.z);
      this.speed = moved / dt;
      this.moveAmt += (Math.min(1, this.speed / PLAYER.walk) - this.moveAmt) * damp(14, dt);
      const strideLen = this.sprint ? 1.55 : this.crouch ? 0.65 : 1.15;
      const prev = this.stride;
      this.stride += (moved / strideLen) * Math.PI;
      if (Math.floor(this.stride / Math.PI) !== Math.floor(prev / Math.PI)) this.audio.step(this.sprint, undefined, undefined, this.crouch);
    } else {
      this.vel.set(0, 0, 0);
      this.speed = 0;
      this.moveAmt += (0 - this.moveAmt) * damp(14, dt);
    }
    this.groundY += (this.pos.y - this.groundY) * damp(this.body.grounded ? 16 : 60, dt);

    // weapon
    if (inp.hit('KeyF') && !this.dead) {
      this.flashlightOn = !this.flashlightOn;
      this.audio.click('light');
    }
    if (inp.hit('KeyR') && !this.dead) this.net.send({ t: 'reload' });
    this.adsT += ((wantAds && !this.sprint ? 1 : 0) - this.adsT) * damp(24, dt);
    this.fireCd = Math.max(0, this.fireCd - dt);
    if (inp.mouseDown(0) && !this.dead && !reloading) {
      if (this.ammo > 0) {
        if (this.fireCd <= 0) {
          this.fire();
          this.fireCd = 60 / WEAPON.rpm;
        }
      } else if (inp.mouseHit(0)) {
        this.audio.dryFire();
        this.net.send({ t: 'reload' });
      }
    }
    if (reloading) {
      if (!this.wasReloading) this.reloadStage = 0;
      const t = 1 - me.reload / (WEAPON.reloadMs / 1000);
      if (this.reloadStage === 0 && t > 0.18) {
        this.audio.reload('magout');
        this.reloadStage = 1;
      } else if (this.reloadStage === 1 && t > 0.58) {
        this.audio.reload('magin');
        this.reloadStage = 2;
      } else if (this.reloadStage === 2 && t > 0.8) {
        this.audio.reload('bolt');
        this.reloadStage = 3;
      }
      if (!this.view.reloading) this.view.startReload();
    } else if (this.wasReloading) this.view.cancelReload();
    this.wasReloading = reloading;
    this.ammo = me.ammo;
    this.reserve = me.reserve;

    // camera rig: stride bob + breathing + handheld noise + recoil
    const targetEye = this.dead ? 0.28 : this.crouch ? PLAYER.crouchEye : PLAYER.eye;
    this.eyeY += (targetEye - this.eyeY) * damp(this.dead ? 5 : 18, dt);
    this.recoilPitch -= this.recoilPitch * damp(12, dt);
    this.recoilYaw -= this.recoilYaw * damp(12, dt);
    this.shake = Math.max(0, this.shake - dt * 3.2);
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    this.sprintCam += ((this.sprint ? 1 : 0) - this.sprintCam) * damp(12, dt);
    const bobK = this.moveAmt * (1 - 0.7 * this.adsT) * (this.crouch ? 0.6 : 1 + 0.55 * this.sprintCam);
    const bobY = -Math.cos(this.stride * 2) * 0.022 * bobK;
    const bobX = Math.sin(this.stride) * 0.016 * bobK;
    // chest-mount motion: breathing (quicker after sprinting) plus slow, irregular postural sway
    this.exert += ((this.sprint && this.speed > 3 ? 1 : 0) - this.exert) * damp(0.45, dt);
    const br = Math.sin(time * (1.7 + 1.5 * this.exert));
    const breathe = br * (0.0055 + 0.006 * this.exert);
    const nx = (Math.sin(time * 0.83) * 0.6 + Math.sin(time * 2.31 + 1.3) * 0.4 + Math.sin(time * 0.37 + 0.5) * 0.8) * 0.0045 + (Math.random() - 0.5) * 0.03 * this.shake;
    const ny = (Math.sin(time * 1.07 + 0.7) * 0.6 + Math.sin(time * 2.93) * 0.4 + Math.sin(time * 0.29) * 0.7) * 0.0038 + br * 0.0025 + (Math.random() - 0.5) * 0.03 * this.shake;
    const swayRoll = Math.sin(time * 0.61) * 0.006 + Math.sin(time * 1.9 + 2) * 0.003;
    this.viewNx = nx;
    this.viewNy = ny;
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const side = this.vel.x * rx + this.vel.z * rz;
    const cam = this.camera;
    cam.position.set(this.pos.x + rx * bobX, this.groundY + this.eyeY + bobY + breathe, this.pos.z + rz * bobX);
    cam.rotation.set(
      clamp(this.pitch + this.recoilPitch + ny - Math.cos(this.stride * 2) * 0.0035 * bobK, -1.5, 1.5),
      this.yaw + this.recoilYaw + nx,
      -side * 0.004 + Math.sin(this.stride) * 0.005 * bobK + swayRoll + (this.dead ? 0.5 : 0),
    );
    cam.fov = lerp(78 + 4 * this.sprintCam, 55, this.adsT);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const fwd = cam.getWorldDirection(tmpA);

    // flashlight (beam lags the view a touch), bounce estimate for the viewmodel fill light
    this.beamDir.lerp(fwd, damp(35, dt)).normalize();
    this.flashI += ((this.flashlightOn && !this.dead ? 1 : 0) - this.flashI) * damp(30, dt);
    const spot = this.spot;
    spot.intensity = FLASH_I * this.flashI;
    spot.position.copy(cam.position).addScaledVector(fwd, 0.25);
    spot.position.x += rx * 0.14;
    spot.position.z += rz * 0.14;
    spot.position.y -= 0.12;
    spot.target.position.copy(spot.position).addScaledVector(this.beamDir, 10);
    this.updateBeamFx(time);
    const wh = raycastBoxes([cam.position.x, cam.position.y, cam.position.z], [fwd.x, fwd.y, fwd.z], map.colliders, 12);
    const bounce = wh ? Math.pow(1 - wh.t / 12, 2) : 0;
    // a figure standing in the beam counts as a near surface for the sensor as well
    let near = wh ? wh.t : 12;
    const figure = (actors: Iterable<Actor>): void => {
      for (const o of actors) {
        const p = o.h.root.position;
        const vx = p.x - cam.position.x;
        const vy = p.y + 1.2 - cam.position.y;
        const vz = p.z - cam.position.z;
        const t = vx * fwd.x + vy * fwd.y + vz * fwd.z;
        if (t > 0.2 && t < near && Math.hypot(vx - fwd.x * t, vy - fwd.y * t, vz - fwd.z * t) < 0.6) near = t;
      }
    };
    figure(this.enemies.values());
    figure(this.ops.values());
    const close = Math.pow(1 - Math.min(near, 12) / 12, 2);

    this.view.update(dt, {
      ads: this.adsT,
      sprint: this.sprint && this.speed > 2 ? 1 : 0,
      phase: this.stride,
      move: this.moveAmt,
      dx: inp.dx,
      dy: inp.dy,
      bounce,
      flashlight: this.flashlightOn && !this.dead,
      crouch: this.crouch ? 1 : 0,
    });
    // the viewmodel scene is camera-local: its camera stays at the origin, so the rifle pose IS the offset

    // sensor exposure: blown out when the beam hits something close, recovers slowly
    const targetExp = (this.flashlightOn ? 1.15 : 0.8) * (1 - (this.flashlightOn ? 0.78 : 0.3) * close) * map.theme.exposure;
    // auto-exposure lags like a real sensor: sweeping onto something bright leaves the picture briefly
    // over-exposed, then it settles in ~0.4 s; opening up again (towards darkness) is quicker
    this.exposure += (targetExp * (1 - 0.22 * this.aeKick) - this.exposure) * damp(targetExp < this.exposure ? 2.6 : 6.5, dt);
    this.aeKick = Math.max(0, this.aeKick - dt / 0.45);
    this.audio.setListener(this.pos.x, this.pos.z, this.yaw, this.pos.y);
    this.updateRadio();

    // network state at 20 Hz
    this.stateAcc += dt;
    if (!this.debugFreeze && this.stateAcc >= 1 / 20) {
      this.stateAcc = 0;
      const flags = (this.crouch ? F_CROUCH : 0) | (this.sprint ? F_SPRINT : 0) | (this.adsT > 0.5 ? F_ADS : 0) | (this.flashlightOn ? F_FLASHLIGHT : 0) | (reloading ? F_RELOADING : 0);
      this.net.send({ t: 'state', n: ++this.stateSeq, p: [this.pos.x, this.pos.y, this.pos.z], yaw: this.yaw, pitch: this.pitch, f: flags });
    }

    this.updateRemotes(dt);

    // HUD
    const h = this.remote.hostage;
    const ms = this.missionState;
    const dh = Math.hypot(this.pos.x - map.hostage.pos[0], this.pos.z - map.hostage.pos[2]);
    const nearHostage = h.state === 0 && dh < HOSTAGE.range && Math.abs(this.pos.y - map.hostage.pos[1]) < 1.2 && !this.dead;
    if (!this.saidLocate && h.state === 0 && dh < 10 && Math.abs(this.pos.y - map.hostage.pos[1]) < 2 && (!ms || ms.stage === 1)) {
      this.saidLocate = true;
      this.audio.radio('locate_hostage');
    }
    if (ms) {
      // campaign: the objective in progress decides what can be done right now
      if (ms.stage === 1 && nearHostage) {
        this.hud.prompt('<kbd>E</kbd>SECURE HOSTAGE');
        if (inp.hit('KeyE')) this.net.send({ t: 'interact' });
      } else if (h.state === 1 && h.by === this.net.pid) this.hud.prompt('SECURING HOSTAGE', h.progress);
      else if (ms.stage === 2 && ms.extractProgress > 0) this.hud.prompt('EXTRACTING · HOLD POSITION', ms.extractProgress);
      else this.hud.prompt(null);
      let target = '';
      if (ms.stage === 1) {
        const dy = map.hostage.pos[1] - this.pos.y;
        target = `HOSTAGE ${Math.round(dh)} M${dy > 1.5 ? ' ▲' : dy < -1.5 ? ' ▼' : ''}`;
      } else if (ms.stage === 2 && this.mission) {
        let best = Infinity;
        for (const e of this.mission.extraction) best = Math.min(best, Math.hypot(e[0] - this.pos.x, e[2] - this.pos.z));
        target = `EXTRACTION ${Math.round(best)} M`;
      }
      this.hud.setTarget(target);
    } else if (nearHostage) {
      this.hud.prompt('<kbd>E</kbd>SECURE HOSTAGE');
      if (inp.hit('KeyE')) this.net.send({ t: 'interact' });
    } else if (h.state === 1 && h.by === this.net.pid) this.hud.prompt('SECURING HOSTAGE', h.progress);
    else this.hud.prompt(null);
    this.hud.setCompass((-this.yaw * 180) / Math.PI, this.compassMarks());
    this.hud.setVignette(Math.max(this.hurt, this.hp <= 35 && !this.dead ? 0.32 + 0.1 * Math.sin(time * 4) : 0));
    this.hud.setAmmo(this.ammo, this.reserve, reloading);
    this.hud.setHealth(this.hp);
    this.hud.setStance(`${this.crouch ? 'CROUCH' : this.sprint ? 'SPRINT' : 'STAND'} · LIGHT ${this.flashlightOn ? 'ON' : 'OFF'}`);
    this.hud.setAds(this.adsT > 0.4);
    this.hud.down(this.dead ? (this.respawnAt - Date.now()) / 1000 : null, this.roomMode !== 'classic' || !this.mission);
    this.statusAcc += dt;
    if (this.statusAcc > 0.5) {
      this.statusAcc = 0;
      const bots = [...this.roster.values()].filter((r) => r.bot).length;
      this.hud.setStatus(`ROOM ${this.roomCode} · ${this.opCount} HUMAN${this.opCount === 1 ? '' : 'S'}${bots ? ` + ${bots} BOT${bots === 1 ? '' : 'S'}` : ''} · PING ${Math.round(this.net.rtt)} ms · ${this.remote.snapsPerSec} SNAP/s`);
    }
    // team scores + clock, and the scoreboard while it is held open
    this.scoreAcc += dt;
    if (this.scoreAcc > 0.25) {
      this.scoreAcc = 0;
      const sc = this.remote.scores;
      this.hud.setMatchBar(
        this.roomMode === 'tdm' && sc
          ? `<span class="blue">${TEAM_NAMES[0]} <b>${sc[0]}</b></span><span class="tm">${this.clock(this.remote.timeLeftMs)}</span><span class="red"><b>${sc[1]}</b> ${TEAM_NAMES[1]}</span>`
          : null,
      );
      if (this.scoreboard) this.hud.setScoreboard(this.scoreboardHtml());
    }
  }

  /** Objective markers for the compass: the hostage, then the nearest extraction point. */
  private compassMarks(): CompassMarker[] {
    marks.length = 0;
    const add = (x: number, z: number, kind: CompassMarker['kind']): void => {
      const dx = x - this.pos.x;
      const dz = z - this.pos.z;
      marks.push({ bearing: (Math.atan2(dx, -dz) * 180) / Math.PI, dist: Math.hypot(dx, dz), kind });
    };
    const ms = this.missionState;
    if (ms) {
      if (ms.stage === 1) add(this.map.hostage.pos[0], this.map.hostage.pos[2], 'hostage');
      else if (ms.stage === 2 && this.mission) {
        let best: Vec3 | null = null;
        let bestD = Infinity;
        for (const e of this.mission.extraction) {
          const d = Math.hypot(e[0] - this.pos.x, e[2] - this.pos.z);
          if (d < bestD) {
            bestD = d;
            best = e;
          }
        }
        if (best) add(best[0], best[2], 'extract');
      }
    } else if (this.remote.hostage.state !== 2) add(this.map.hostage.pos[0], this.map.hostage.pos[2], 'hostage');
    return marks;
  }

  /** Time-warning radio lines driven by the match clock (the mission's own countdown in a campaign match). */
  private updateRadio(): void {
    const ms = this.missionState;
    const left = ms ? ms.timeLeftMs : this.remote.timeLeftMs > 0 ? this.remote.timeLeftMs : MATCH_TIME_LIMIT_MS - (Date.now() + this.net.serverOffset - this.matchStartAt);
    if (!this.warned2 && left <= 120000) {
      this.warned2 = true;
      if (left > 60000) this.audio.radio('time');
    }
    if (!this.warned1 && left <= 60000) {
      this.warned1 = true;
      this.audio.radio('urgent');
    }
  }

  private updateRemotes(dt: number): void {
    const ts = Date.now() + this.net.serverOffset - 100;
    // Interpolated placement; returns the apparent speed (m/s) or -1 when there is no sample yet.
    const place = (a: Actor, track: Parameters<RemoteWorld['sample']>[0], scaleY: boolean): number => {
      if (!this.remote.sample(track, ts, S)) return -1;
      const root = a.h.root;
      const sp = Math.hypot(S.x - root.position.x, S.z - root.position.z) / Math.max(dt, 1e-3);
      root.position.set(S.x, S.y, S.z);
      root.rotation.y = S.yaw;
      if (scaleY) {
        a.crouch += (((S.a & F_CROUCH) !== 0 ? 1 : 0) - a.crouch) * damp(10, dt);
        root.scale.y = 1 - 0.36 * a.crouch;
      }
      return sp;
    };
    for (const [id, track] of this.remote.players) {
      if (id === this.net.pid) continue;
      const op = this.ops.get(id);
      if (!op) continue;
      const sp = place(op, track, true);
      if (sp < 0) continue;
      const dead = (S.a & F_DEAD) !== 0;
      op.h.setFlashlight((S.a & F_FLASHLIGHT) !== 0 && !dead);
      if (dead) op.h.setDead();
      op.h.update(dt, sp, true, S.pitch);
      // remote footsteps: one per stride, at reduced volume
      if (!dead && sp > 0.6 && sp < 12) {
        const sprinting = (S.a & F_SPRINT) !== 0;
        op.stride += sp * dt;
        if (op.stride >= (sprinting ? 1.55 : 1.15)) {
          op.stride = 0;
          this.audio.step(sprinting, S.x, S.z, (S.a & F_CROUCH) !== 0, S.y);
        }
      }
    }
    let hostile = false;
    let alive = 0;
    for (const [id, track] of this.remote.enemies) {
      const e = this.enemies.get(id);
      if (!e) continue;
      const sp = place(e, track, false);
      if (sp < 0) continue;
      const state = S.a;
      if (state === ENEMY_STATE.DEAD) e.h.setDead();
      else {
        alive++;
        if (state >= ENEMY_STATE.ALERT) hostile = true;
      }
      e.h.update(dt, sp, state === ENEMY_STATE.ATTACK);
    }
    // radio: first contact, and the area being clear
    if (hostile && !this.saidContact) {
      this.saidContact = true;
      this.audio.radio('contact');
    }
    if (!this.saidClear && !this.mission && this.remote.enemies.size > 0 && alive === 0) {
      this.saidClear = true;
      this.audio.radio('clear');
    }
    this.hostage?.setRescued(this.remote.hostage.state === 2);
  }

  /** Light shaft + dust motes: both follow the weapon light and fade with it. */
  private updateBeamFx(time: number): void {
    const on = this.flashI > 0.02;
    this.shaft.visible = on;
    this.core.visible = on;
    this.motes.visible = on;
    for (const sp of this.haze) sp.visible = on;
    if (!on) return;
    const s = this.spot;
    const dir = this.beamDir;
    for (let i = 0; i < this.haze.length; i++) {
      const sp = this.haze[i]!;
      const d = HAZE_D[i]!;
      sp.position.copy(s.position).addScaledVector(dir, d);
      const r = d * 0.2 * 1.3; // roughly the spill cone's radius at this distance
      sp.scale.set(r * 2, r * 2, 1);
      sp.material.opacity = (0.06 * this.flashI) / (1 + d * 0.25);
    }
    this.shaft.position.copy(s.position).addScaledVector(dir, 0.6); // start the haze a little ahead of the lens
    this.shaft.lookAt(tmpC.copy(this.shaft.position).sub(dir)); // the cone opens toward -Z
    (this.shaft.material as THREE.ShaderMaterial).uniforms.uOpacity!.value = 0.11 * this.flashI;
    this.core.position.copy(this.shaft.position);
    this.core.quaternion.copy(this.shaft.quaternion);
    (this.core.material as THREE.ShaderMaterial).uniforms.uOpacity!.value = 0.2 * this.flashI;
    const cam = this.camera.position;
    const pos = this.motePos;
    const col = this.moteCol;
    const base = this.moteBase;
    const cosO = Math.cos(0.3);
    const cosI = Math.cos(0.1);
    for (let i = 0; i < MOTES; i++) {
      const o = i * 4;
      const x = cam.x + ((((base[o]! + time * 0.03 - cam.x) % 6) + 9) % 6) - 3; // wrap a 6 m box around the camera
      const z = cam.z + ((((base[o + 2]! + time * 0.02 - cam.z) % 6) + 9) % 6) - 3;
      const y = this.pos.y + base[o + 1]! + Math.sin(time * 0.4 + i) * 0.05;
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      const vx = x - s.position.x;
      const vy = y - s.position.y;
      const vz = z - s.position.z;
      const along = vx * dir.x + vy * dir.y + vz * dir.z;
      const c = along / (Math.hypot(vx, vy, vz) || 1e-3);
      let k = 0;
      if (along > 0.3 && along < 14) k = clamp((c - cosO) / (cosI - cosO), 0, 1) * (1 - along / 14) * Math.min(1, along / 1.5);
      k *= base[o + 3]! * this.flashI * 0.8;
      col[i * 3] = 0.78 * k;
      col[i * 3 + 1] = 0.85 * k;
      col[i * 3 + 2] = k;
    }
    this.motes.geometry.attributes.position!.needsUpdate = true;
    this.motes.geometry.attributes.color!.needsUpdate = true;
  }

  /** Menu backdrop: the camera dollies slowly past a lit operator; the match countdown keeps the spawn view. */
  private updateIdle(dt: number, time: number): void {
    const cam = this.camera;
    const inMenu = this.mode === 'lobby';
    if (this.menuOp) this.menuOp.root.visible = inMenu;
    if (inMenu) {
      const shot = MENU_SHOTS[this.map.name] ?? MENU_SHOTS.compound_v1!;
      const a = shot.from;
      const b = shot.to;
      this.menuT += dt;
      const s = this.reducedMotion ? 0.5 : 0.5 - 0.5 * Math.cos((this.menuT * Math.PI * 2) / 52);
      const portrait = cam.aspect < 1;
      cam.position.set(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s + Math.sin(time * 1.1) * 0.005, a[2] + (b[2] - a[2]) * s);
      const midX = (a[0] + b[0]) / 2;
      const midZ = (a[2] + b[2]) / 2;
      let dx = shot.op[0] - midX;
      let dz = shot.op[2] - midZ;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      // aim left of the operator (the navigation sits on the left), so they stand in the right third
      const side = portrait ? 0 : 0.4;
      cam.lookAt(tmpA.set(shot.op[0] + dz * side, shot.op[1] + (portrait ? 0.95 : 0.98), shot.op[2] - dx * side));
      cam.rotateZ(Math.sin(time * 0.21) * 0.005);
      cam.fov = portrait ? 62 : 44;

      const op = (this.menuOp ??= this.makeMenuOperator());
      op.root.visible = true;
      op.root.position.set(shot.op[0], shot.op[1], shot.op[2]);
      op.root.rotation.y = Math.atan2(-(midX - shot.op[0]), -(midZ - shot.op[2])) + shot.turn;
      op.update(dt, 0, false);
      // warm key: from the camera side, swung 40 degrees to the operator's right; cool rim from behind
      const c = Math.cos(0.7);
      const sn = Math.sin(0.7);
      const kx = -dx * c - dz * sn;
      const kz = -dz * c + dx * sn;
      this.menuKey.position.set(shot.op[0] + kx * 3.1, shot.op[1] + 2.6, shot.op[2] + kz * 3.1);
      this.menuKey.target.position.set(shot.op[0], shot.op[1] + 1.25, shot.op[2]);
      this.menuKey.intensity = 95;
      this.menuRim.position.set(shot.op[0] + dx * 2.3 + dz * 1.5, shot.op[1] + 2.2, shot.op[2] + dz * 2.3 - dx * 1.5);
      this.menuRim.intensity = 34;
    } else {
      this.menuKey.intensity = 0;
      this.menuRim.intensity = 0;
      if (this.mode === 'countdown') {
        cam.position.set(this.pos.x, this.pos.y + PLAYER.eye + Math.sin(time * 1.3) * 0.006, this.pos.z);
        cam.rotation.set(0, this.yaw + Math.sin(time * 0.9) * 0.003, Math.sin(time * 0.13) * 0.012);
        cam.fov = 78;
      }
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const fwd = cam.getWorldDirection(tmpA);
    this.beamDir.lerp(fwd, damp(16, 0.016)).normalize();
    // the weapon light is only a soft fill in the menu
    this.flashI += ((inMenu ? 0.3 : 1) - this.flashI) * 0.2;
    this.spot.intensity = FLASH_I * this.flashI;
    this.spot.position.copy(cam.position).addScaledVector(fwd, 0.25);
    this.spot.position.y -= 0.12;
    this.spot.target.position.copy(this.spot.position).addScaledVector(this.beamDir, 10);
    this.updateBeamFx(time);
    this.hurt = Math.max(0, this.hurt - 0.02);
    this.exposure += ((inMenu ? 0.95 : 1.1) * this.map.theme.exposure - this.exposure) * 0.02;
  }

  private makeMenuOperator(): Humanoid {
    const h = buildHumanoid('operator');
    h.setFlashlight(false);
    this.scene.add(h.root);
    return h;
  }

  // ------------------------------------------------------------------ frame
  frame(dt: number, time: number): void {
    const now = performance.now();
    const real = Math.min(Math.max((now - this.lastFrameAt) / 1000, 0), 0.25);
    // backdrop: half rate is plenty (the clock only advances on rendered frames)
    if (this.mode === 'lobby' && real * 1000 < MENU_FRAME_MS) return;
    this.lastFrameAt = now;
    dt = Math.min(Math.max(dt, 0), 0.25);
    if (this.mode === 'match') {
      if (dt <= 0.05) this.updateMatch(dt, time);
      else {
        // Low rendering rates must not slow the game itself down.
        const count = Math.ceil(dt / 0.05);
        for (let i = 0; i < count; i++) {
          this.updateMatch(dt / count, time - dt + (dt * (i + 1)) / count);
          this.input.consumeStep();
        }
      }
    } else this.updateIdle(real, time);
    if (this.mode === 'match') {
      this.pickups.update(time, dt);
      this.beacons.update(time);
    }
    this.level.update(time, this.camera.position, this.pool);
    this.fx.update(dt);
    this.hud.update(dt);

    const u = this.post.uniforms;
    u.uTime.value = time;
    u.uAds.value = this.mode === 'match' ? this.adsT : 0;
    u.uHurt.value = this.mode === 'match' ? Math.max(this.hurt, this.hp <= 35 && !this.dead ? 0.25 : 0) : 0;
    u.uDead.value = this.mode === 'match' && this.dead ? 1 : 0;
    u.uExposure.value = this.exposure;
    // shutter smear for this frame (about 1/80 s of exposure) while turning, zero in menus
    const live = this.mode === 'match' && !this.dead;
    // shutter smear: only on genuinely fast flicks (deadzone), and never more than a few pixels
    const dead = (v: number): number => (Math.abs(v) < 2 ? 0 : v - Math.sign(v) * 2);
    u.uTurnVel.value.set(live ? clamp(dead(this.turnVel.x) * 0.012, -0.007, 0.007) : 0, live ? clamp(dead(this.turnVel.y) * 0.012, -0.005, 0.005) : 0);

    const r = this.renderer;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, this.camera);
    if (this.view.root.visible) {
      r.clearDepth();
      r.render(this.view.scene, this.view.camera);
    }
    this.post.render(r, this.rt.texture, this.rt.width, this.rt.height);
  }
}
