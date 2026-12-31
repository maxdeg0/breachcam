// BREACHCAM audio engine: music, map ambience, spatial gunshots with map-dependent convolution reverb,
// surface footsteps, reload foley, feedback sounds, UI ticks and queued radio transmissions.
//
// Assets are MP3 files under public/assets/audio (see manifest.ts) that are fetched and decoded lazily.
// Every sample-backed sound has a small procedural fallback, so a missing or undecodable file never
// silences the game. Public API: setScene(), setMap(), setVolumes(), radio(), missionStart(), ...
import type { MapDef } from '../../shared/map';
import { LOOP_KEYS, type LoopKey } from '../../shared/audio/assets';
import { RADIO_PRIORITY, RadioQueue, type RadioPriority } from '../../shared/audio/radioQueue';
import { profileFor, surfaceAt, type ReverbId, type SceneId, type SceneProfile, type Surface } from '../../shared/audio/scenes';
import { ASSETS, RADIO_LINES, isLoopKey } from './manifest';
import { REVERBS, buildImpulse } from './reverb';

export interface AudioVolumes {
  /** 0..1 overall level (everything is scaled by it) */
  master: number;
  /** 0..1 */
  music: number;
  /** 0..1 (also scales the radio voice) */
  sfx: number;
  muted: boolean;
  /** Mute music only while keeping SFX/ambience audible. */
  musicMuted?: boolean;
}

export interface RadioEvent {
  key: string;
  text: string;
  phase: 'start' | 'end';
}

export type UiSound = 'hover' | 'click' | 'back' | 'toggle' | 'error';
export type ClickKind = 'magout' | 'magin' | 'bolt' | 'light' | 'dry' | 'ui' | 'hit' | 'kill' | 'hurt' | 'secure';
export type MatchResult = 'success' | 'failed';

interface PlayOpts {
  gain: number;
  rate?: number;
  /** Voice category (for per-category polyphony limits). */
  cat: string;
  /** World position: makes the sound spatial (pan, distance roll-off, air absorption, speed-of-sound delay). */
  x?: number;
  z?: number;
  /** Distance (m) at which a spatial sound is at half level. */
  ref?: number;
  /** Reverb send level (0 = dry). */
  send?: number;
  delay?: number;
  /** Minimum seconds between two plays of the same key. */
  gap?: number;
  bus?: AudioNode;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  nodes: AudioNode[];
  cat: string;
  start: number;
}

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

interface Reverb {
  id: Exclude<ReverbId, 'none'>;
  conv: ConvolverNode;
  out: GainNode;
}

const STORE_KEY = 'breachcam.audio.v1';
const MAX_VOICES = 36;
const MAX_LOADS = 4;
/** Per-category simultaneous voices; beyond this the oldest voice of the category is faded out. */
const CAT_MAX: Record<string, number> = { gun: 9, step: 6, mech: 4, radio: 2, ui: 3, feedback: 4 };
const DUCK_LEVEL = 0.3;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private comp!: DynamicsCompressorNode;
  private musicBus!: GainNode;
  private musicFilter!: BiquadFilterNode;
  private combatHeat = 0;
  private combatTimer = 0;
  private ambBus!: GainNode;
  private duck!: GainNode;
  private sfxBus!: GainNode;
  private radioBus!: GainNode;
  private reverbIn!: GainNode;
  private outAnalyser!: AnalyserNode;
  private musicAnalyser!: AnalyserNode;
  private noise!: AudioBuffer;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private readonly rawCache = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly failed = new Set<string>();
  private readonly loops = new Map<string, Loop>();
  private readonly reverbs = new Map<string, Reverb>();
  private readonly voices = new Set<Voice>();
  private readonly lastPlay = new Map<string, number>();
  private readonly queue = new RadioQueue();
  private radioToken = 0;
  private radioVoice: { src: AudioBufferSourceNode | null; gain: GainNode | null; timer: number } | null = null;
  private lastRadio = { key: '', at: 0 };
  private vols: AudioVolumes = { master: 0.9, music: 0.7, sfx: 0.85, muted: false, musicMuted: false };
  private scene: SceneId = 'menu';
  private profile: SceneProfile = profileFor('menu');
  private reverbId: ReverbId = 'none';
  private map: MapDef | null = null;
  private surfaceHint: Surface | null = null;
  private lx = 0;
  private ly = 0;
  private lz = 0;
  private lyaw = 0;
  private zoneX = NaN;
  private zoneZ = NaN;
  private lastRifle = 0;
  private lastStep = new Map<string, number>();
  private activeLoads = 0;
  private readonly waitingLoads: (() => void)[] = [];
  private hidden = false;
  private unlockAttempts = 0;
  /** Last error swallowed by the engine (audio is optional); surfaced by debug(). */
  private lastError = '';

  /** Radio subtitle / UI hook: called when a transmission starts and ends. */
  onRadio: (ev: RadioEvent) => void = () => {};
  /** Called whenever the volumes change (settings UI stays in sync). */
  onVolumes: (v: AudioVolumes) => void = () => {};

  constructor() {
    this.loadVolumes();
    if (typeof window === 'undefined') return;
    // Unlock listeners stay installed: every later gesture retries until the context is running.
    const opts = { capture: true, passive: true } as const;
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown'] as const) window.addEventListener(ev, this.unlock, opts);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pageshow', this.onVisibility);
    // Warm the menu theme bytes before any gesture, so the first click starts the music almost at once.
    window.setTimeout(() => void this.raw('music_menu'), 1500);
  }

  // ------------------------------------------------------------------ lifecycle / unlock

  /**
   * Create / resume the AudioContext. Must run synchronously inside a user-gesture handler
   * (pointerdown, touchend, click, keydown) — it is wired to all four in the constructor.
   */
  private readonly unlock = (): void => {
    try {
      if (!this.ctx) this.initContext();
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state !== 'running') {
        this.unlockAttempts++;
        // iOS: a (silent) buffer must be started inside the gesture for the context to unlock.
        const s = ctx.createBufferSource();
        s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        s.connect(ctx.destination);
        s.onended = () => {
          try {
            s.disconnect();
          } catch {
            /* already gone */
          }
        };
        s.start(0);
        const p = ctx.resume() as unknown;
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
      }
      this.pump();
    } catch (e) {
      // Audio is optional: the game keeps running without it.
      this.lastError = `unlock: ${String(e)}`;
    }
  };

  /** Public alias kept for compatibility: call from a user gesture. */
  resume(): void {
    this.unlock();
  }

  private initContext(): void {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.vols.muted ? 0 : this.vols.master;
    // master compressor / limiter: keeps stacked gunshots and music from clipping
    const comp = (this.comp = ctx.createDynamicsCompressor());
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;
    this.outAnalyser = ctx.createAnalyser();
    this.outAnalyser.fftSize = 2048;
    this.master.connect(comp).connect(this.outAnalyser).connect(ctx.destination);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.vols.musicMuted ? 0 : this.vols.music;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 20000;
    this.musicFilter.Q.value = 0.7;
    this.musicAnalyser = ctx.createAnalyser();
    this.musicAnalyser.fftSize = 2048;
    this.duck = ctx.createGain();
    this.musicBus.connect(this.musicFilter).connect(this.musicAnalyser).connect(this.duck).connect(this.master);
    if (!this.combatTimer) {
      this.combatTimer = window.setInterval(() => this.decayCombat(), 250);
    }
    this.ambBus = ctx.createGain();
    this.ambBus.gain.value = this.vols.music;
    this.ambBus.connect(this.duck);
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = this.vols.sfx;
    this.sfxBus.connect(this.master);
    this.radioBus = ctx.createGain();
    this.radioBus.gain.value = 1;
    this.radioBus.connect(this.sfxBus);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 0;
    this.reverbIn.connect(this.sfxBus);

    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    ctx.onstatechange = () => this.pump();
    // Whatever is needed for the current scene (and the menu theme first).
    void this.load('music_menu');
    this.applyScene();
  }

  /** Called whenever the context state may have changed. */
  private pump(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.applyScene();
  }

  private readonly onVisibility = (): void => {
    const ctx = this.ctx;
    if (!ctx) return;
    if (document.hidden) {
      this.hidden = true;
      try {
        this.fade(this.master.gain, 0, 0.12);
        window.setTimeout(() => {
          if (this.hidden && this.ctx?.state === 'running') void this.ctx.suspend().catch(() => {});
        }, 220);
      } catch {
        /* ignore */
      }
    } else {
      this.hidden = false;
      try {
        const p = ctx.resume() as unknown;
        if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => {});
        this.fade(this.master.gain, this.vols.muted ? 0 : this.vols.master, 0.4);
      } catch {
        /* ignore */
      }
      this.pump();
    }
  };

  private running(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  private fade(p: AudioParam, v: number, seconds: number): void {
    const t = this.ctx!.currentTime;
    try {
      p.cancelScheduledValues(t);
      p.setTargetAtTime(v, t, Math.max(0.004, seconds / 3.5));
    } catch {
      /* very old engines: fall back to a step */
      p.value = v;
    }
  }

  // ------------------------------------------------------------------ volumes

  private loadVolumes(): void {
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const v = JSON.parse(raw) as Partial<AudioVolumes>;
      if (typeof v.master === 'number' && Number.isFinite(v.master)) this.vols.master = clamp01(v.master);
      if (typeof v.music === 'number' && Number.isFinite(v.music)) this.vols.music = clamp01(v.music);
      if (typeof v.sfx === 'number' && Number.isFinite(v.sfx)) this.vols.sfx = clamp01(v.sfx);
      if (typeof v.muted === 'boolean') this.vols.muted = v.muted;
      if (typeof v.musicMuted === 'boolean') this.vols.musicMuted = v.musicMuted;
    } catch {
      /* storage may be blocked */
    }
  }

  getVolumes(): AudioVolumes {
    return { ...this.vols };
  }

  /** Set any of master / music / sfx (0..1) and muted; persisted in localStorage. */
  setVolumes(v: Partial<AudioVolumes>): void {
    if (typeof v.master === 'number' && Number.isFinite(v.master)) this.vols.master = clamp01(v.master);
    if (typeof v.music === 'number' && Number.isFinite(v.music)) this.vols.music = clamp01(v.music);
    if (typeof v.sfx === 'number' && Number.isFinite(v.sfx)) this.vols.sfx = clamp01(v.sfx);
    if (typeof v.muted === 'boolean') this.vols.muted = v.muted;
    if (typeof v.musicMuted === 'boolean') this.vols.musicMuted = v.musicMuted;
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(this.vols));
    } catch {
      /* storage may be blocked */
    }
    if (this.ctx) {
      this.fade(this.musicBus.gain, this.vols.musicMuted ? 0 : this.vols.music, 0.08);
      this.fade(this.ambBus.gain, this.vols.music, 0.08);
      this.fade(this.sfxBus.gain, this.vols.sfx, 0.08);
      this.fade(this.master.gain, this.vols.muted ? 0 : this.vols.master, 0.08);
    }
    this.onVolumes(this.getVolumes());
  }

  get muted(): boolean {
    return this.vols.muted;
  }

  set muted(m: boolean) {
    this.setVolumes({ muted: m });
  }

  setMuted(m: boolean): void {
    this.setVolumes({ muted: m });
  }

  // ------------------------------------------------------------------ scene / map

  /** Switch the soundscape: 'menu' or a map id (safehouse, warehouse, compound, compound_v1, ...). */
  setScene(id: SceneId): void {
    const profile = profileFor(id);
    if (id === this.scene && profile === this.profile) return;
    this.scene = id;
    this.profile = profile;
    this.zoneX = NaN;
    if (this.ctx) {
      this.applyScene();
      this.preloadScene();
    }
  }

  getScene(): SceneId {
    return this.scene;
  }

  /** The map used for footstep surfaces and per-area reverb zones. */
  setMap(map: MapDef): void {
    this.map = map;
  }

  /** Footstep surface for places where the map has no floor box (e.g. an open yard). */
  setSurfaceHint(surface: Surface | null): void {
    this.surfaceHint = surface;
  }

  /** Surface under a world position (the listener's own position when called without arguments). */
  surfaceUnder(x = this.lx, y = this.ly, z = this.lz): Surface {
    const fallback = this.surfaceHint ?? this.profile.defaultSurface;
    return this.map ? surfaceAt(this.map, x, y, z, fallback) : fallback;
  }

  private loopLevel(key: string): number {
    const p = this.profile;
    if (p.music === 'music_combat') {
      if (key === 'music_combat') return p.musicGain * (1 - 0.52 * this.combatHeat);
      if (key === 'music_combat_intense') return p.musicGain * 1.25 * this.combatHeat;
    } else if (key === p.music) {
      return p.musicGain;
    }
    if (key === p.ambience) return p.ambienceGain;
    return 0;
  }

  /** Raise dynamic combat music intensity during active firefights. */
  spikeCombat(amount = 0.35): void {
    if (this.profile.music !== 'music_combat') return;
    this.combatHeat = clamp01(this.combatHeat + amount);
    this.updateCombatMix(0.45);
  }

  private decayCombat(): void {
    if (this.profile.music !== 'music_combat') {
      if (this.combatHeat > 0) {
        this.combatHeat = 0;
        this.updateCombatMix(0.8);
      }
      return;
    }
    if (this.combatHeat <= 0) return;
    this.combatHeat = Math.max(0, this.combatHeat - 0.032);
    this.updateCombatMix(0.9);
  }

  private updateCombatMix(fadeSec: number): void {
    if (!this.ctx) return;
    const isCombat = this.profile.music === 'music_combat';
    const targetFreq = isCombat ? 1800 + 18200 * this.combatHeat : 20000;
    this.fade(this.musicFilter.frequency, targetFreq, fadeSec);
    for (const key of ['music_combat', 'music_combat_intense'] as const) {
      const loop = this.loops.get(key);
      if (loop) this.fade(loop.gain.gain, this.loopLevel(key), fadeSec);
    }
  }

  private applyScene(): void {
    if (!this.ctx) return;
    const isCombat = this.profile.music === 'music_combat';
    if (!isCombat) this.combatHeat = 0;
    for (const key of LOOP_KEYS) {
      const want = this.loopLevel(key);
      const keepLoaded = want > 0 || (isCombat && key === 'music_combat_intense');
      if (keepLoaded && !this.buffers.has(key)) void this.load(key);
      else if (keepLoaded && !this.loops.has(key)) this.startLoop(key);
      const loop = this.loops.get(key);
      if (loop) {
        this.fade(loop.gain.gain, want, want > 0 ? 1.8 : 1.4);
        if (!keepLoaded) this.stopLoopLater(key);
      }
    }
    this.updateCombatMix(1.2);
    this.applyReverb();
  }

  /** Loops that are no longer part of the scene are stopped once their fade-out is over. */
  private stopLoopLater(key: LoopKey): void {
    window.setTimeout(() => {
      const loop = this.loops.get(key);
      if (!loop || this.loopLevel(key) > 0) return;
      try {
        loop.src.stop();
        loop.src.disconnect();
        loop.gain.disconnect();
      } catch {
        /* already stopped */
      }
      this.loops.delete(key);
    }, 3500);
  }

  private startLoop(key: LoopKey): void {
    const ctx = this.ctx;
    const buf = this.buffers.get(key);
    if (!ctx || !buf || this.loops.has(key)) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    // MP3 padding: trim leading / trailing silence so the loop point is seamless
    const data = buf.getChannelData(0);
    let a = 0;
    let b = data.length - 1;
    while (a < b && Math.abs(data[a]!) < 0.003) a++;
    while (b > a && Math.abs(data[b]!) < 0.003) b--;
    src.loopStart = Math.max(0, a / buf.sampleRate - 0.004);
    src.loopEnd = Math.min(buf.duration, b / buf.sampleRate + 0.004);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(key.startsWith('music_') ? this.musicBus : this.ambBus);
    src.start(0, src.loopStart);
    this.loops.set(key, { src, gain });
  }

  /** Background-load the sounds a scene needs, so the first shot / step is not silent. */
  private preloadScene(): void {
    const keys = ['rifle_1', 'rifle_2', 'rifle_3', 'rifle_enemy', 'magout', 'magin', 'bolt'];
    for (const s of ['wood', 'concrete', 'metal', 'gravel'] as const) keys.push(`step_${s}_1`, `step_${s}_2`);
    for (const k of keys) void this.load(k);
  }

  // ------------------------------------------------------------------ reverb

  private applyReverb(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const p = this.profile;
    let id: ReverbId = p.reverb;
    let level = p.reverbLevel;
    if (p.zones) {
      for (const zn of p.zones) {
        if (zn.test(this.lx, this.lz)) {
          id = zn.reverb;
          level = zn.level;
          break;
        }
      }
    }
    if (id !== this.reverbId) {
      const old = this.reverbs.get(this.reverbId);
      if (old) {
        this.fade(old.out.gain, 0, 0.6);
        window.setTimeout(() => {
          if (this.reverbId !== old.id) {
            try {
              this.reverbIn.disconnect(old.conv);
            } catch {
              /* not connected */
            }
          }
        }, 1000);
      }
      this.reverbId = id;
      if (id !== 'none') {
        let r = this.reverbs.get(id);
        if (!r) {
          const conv = ctx.createConvolver();
          conv.normalize = false; // the IR is already energy-normalised
          conv.buffer = buildImpulse(ctx, REVERBS[id], id.length * 131 + 7);
          const out = ctx.createGain();
          out.gain.value = 0;
          conv.connect(out).connect(this.sfxBus);
          r = { id, conv, out };
          this.reverbs.set(id, r);
        }
        try {
          this.reverbIn.connect(r.conv);
        } catch {
          /* already connected */
        }
        this.fade(r.out.gain, 1, 0.6);
      }
    }
    this.fade(this.reverbIn.gain, id === 'none' ? 0 : level, 0.5);
  }

  // ------------------------------------------------------------------ loading

  private raw(key: string): Promise<ArrayBuffer | null> {
    const cached = this.rawCache.get(key);
    if (cached) return cached;
    const url = ASSETS[key];
    const p: Promise<ArrayBuffer | null> = url
      ? fetch(url)
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null)
      : Promise.resolve(null);
    this.rawCache.set(key, p);
    return p;
  }

  private async withSlot<T>(job: () => Promise<T>): Promise<T> {
    if (this.activeLoads >= MAX_LOADS) await new Promise<void>((r) => this.waitingLoads.push(r));
    this.activeLoads++;
    try {
      return await job();
    } finally {
      this.activeLoads--;
      this.waitingLoads.shift()?.();
    }
  }

  /**
   * Callback form of decodeAudioData (older Safari has no promise version). Some WebKit builds only
   * decode on a running context, so a suspended one is given a moment to start first.
   */
  private async decode(data: ArrayBuffer): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          window.clearTimeout(timer);
          ctx.removeEventListener('statechange', onState);
          resolve();
        };
        const onState = (): void => {
          if (ctx.state === 'running') done();
        };
        const timer = window.setTimeout(done, 1500);
        ctx.addEventListener('statechange', onState);
      });
    }
    return new Promise((resolve) => {
      let done = false;
      const ok = (b: AudioBuffer): void => {
        if (!done) {
          done = true;
          resolve(b);
        }
      };
      const bad = (): void => {
        if (!done) {
          done = true;
          resolve(null);
        }
      };
      try {
        const p = ctx.decodeAudioData(data, ok, bad) as unknown;
        if (p && typeof (p as Promise<AudioBuffer>).then === 'function') (p as Promise<AudioBuffer>).then(ok, bad);
      } catch {
        bad();
      }
    });
  }

  /** Fetch + decode an asset once; resolves to null when the file is missing or cannot be decoded. */
  private load(key: string): Promise<AudioBuffer | null> {
    const ready = this.buffers.get(key);
    if (ready) return Promise.resolve(ready);
    const pending = this.loading.get(key);
    if (pending) return pending;
    if (!this.ctx || this.failed.has(key)) return Promise.resolve(null);
    const p = this.withSlot(async () => {
      try {
        const data = await this.raw(key);
        if (!data) throw new Error('fetch failed');
        const buf = await this.decode(data);
        if (!buf) throw new Error('decode failed');
        this.buffers.set(key, buf);
        if (isLoopKey(key)) {
          this.startLoop(key);
          this.applyScene();
        }
        return buf;
      } catch {
        this.failed.add(key);
        return null;
      } finally {
        this.loading.delete(key);
        this.rawCache.delete(key);
      }
    });
    this.loading.set(key, p);
    return p;
  }

  // ------------------------------------------------------------------ one-shot playback

  private dispose(v: Voice): void {
    if (!this.voices.delete(v)) return;
    for (const n of v.nodes) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  }

  private steal(cat: string): void {
    let oldest: Voice | null = null;
    for (const v of this.voices) if (v.cat === cat && (!oldest || v.start < oldest.start)) oldest = v;
    if (!oldest) return;
    const t = this.ctx!.currentTime;
    try {
      oldest.gain.gain.setTargetAtTime(0, t, 0.012);
      oldest.src.stop(t + 0.06);
    } catch {
      /* already stopped */
    }
  }

  /** Play a sample. Returns false when it could not play (context not running, file missing, throttled). */
  private play(key: string, o: PlayOpts): boolean {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return false;
    const buf = this.buffers.get(key);
    if (!buf) {
      if (!this.failed.has(key)) void this.load(key);
      return false;
    }
    const now = ctx.currentTime;
    const gapKey = `${o.cat}:${key}`;
    if (o.gap && now - (this.lastPlay.get(gapKey) ?? -10) < o.gap) return false;
    if (this.voices.size >= MAX_VOICES) return false;
    let same = 0;
    for (const v of this.voices) if (v.cat === o.cat) same++;
    if (same >= (CAT_MAX[o.cat] ?? 6)) this.steal(o.cat);
    this.lastPlay.set(gapKey, now);

    let gain = o.gain;
    let send = o.send ?? 0;
    let delay = o.delay ?? 0;
    let cutoff = 0;
    let pan = 0;
    const spatial = o.x !== undefined && o.z !== undefined;
    if (spatial) {
      const dx = o.x! - this.lx;
      const dz = o.z! - this.lz;
      const d = Math.hypot(dx, dz);
      const att = 1 / (1 + Math.pow(d / (o.ref ?? 8), 1.3));
      gain *= att;
      // right vector of the listener: (cos yaw, 0, -sin yaw)
      if (d > 0.05) pan = Math.max(-1, Math.min(1, ((dx * Math.cos(this.lyaw) - dz * Math.sin(this.lyaw)) / d) * 0.85));
      cutoff = 18000 / (1 + d / 14);
      delay += Math.min(0.3, d / 343); // speed of sound
      // the reverberant field falls off much more slowly than the direct sound
      send *= 0.5 + 0.5 * Math.sqrt(att);
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate ?? 1;
    const nodes: AudioNode[] = [src];
    let node: AudioNode = src;
    if (cutoff > 0 && cutoff < 15000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      f.Q.value = 0.5;
      node.connect(f);
      node = f;
      nodes.push(f);
    }
    const g = ctx.createGain();
    g.gain.value = gain;
    node.connect(g);
    nodes.push(g);
    let tail: AudioNode = g;
    if (spatial && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      tail = p;
      nodes.push(p);
    }
    tail.connect(o.bus ?? this.sfxBus);
    if (send > 0 && this.reverbId !== 'none') {
      const s = ctx.createGain();
      s.gain.value = send;
      g.connect(s);
      s.connect(this.reverbIn);
      nodes.push(s);
    }
    const voice: Voice = { src, gain: g, nodes, cat: o.cat, start: now };
    src.onended = () => this.dispose(voice);
    this.voices.add(voice);
    src.start(now + delay);
    return true;
  }

  // ------------------------------------------------------------------ procedural helpers (fallbacks + UI)

  private burst(node: AudioNode, gain: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q = 0.8, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(node);
    src.onended = () => {
      try {
        g.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private tone(node: AudioNode, gain: number, dur: number, f0: number, f1: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(node);
    o.onended = () => {
      try {
        g.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Sustained filtered-saw pad used by the stingers. */
  private pad(freqs: number[], dur: number, gain: number, cutoff0: number, cutoff1: number, attack: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(cutoff0, t);
    f.frequency.exponentialRampToValueAtTime(cutoff1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    f.connect(g).connect(this.sfxBus);
    const s = ctx.createGain();
    s.gain.value = 0.45;
    g.connect(s).connect(this.reverbIn);
    for (const hz of freqs) {
      for (const det of [-5, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz;
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.05);
        if (hz === freqs[0] && det < 0) {
          o.onended = () => {
            try {
              g.disconnect();
              s.disconnect();
            } catch {
              /* already disconnected */
            }
          };
        }
      }
    }
  }

  // ------------------------------------------------------------------ listener

  setListener(x: number, z: number, yaw: number, y = 0): void {
    this.lx = x;
    this.lz = z;
    this.lyaw = yaw;
    this.ly = y;
    // per-area reverb (only evaluated when the listener moved to another spot)
    if (this.profile.zones && !(Math.hypot(x - this.zoneX, z - this.zoneZ) <= 0.75)) {
      this.zoneX = x;
      this.zoneZ = z;
      this.applyReverb();
    }
  }

  // ------------------------------------------------------------------ weapons

  private rifleKey(enemy: boolean): string {
    if (enemy) return 'rifle_enemy';
    let i = 1 + Math.floor(Math.random() * 3);
    if (i === this.lastRifle) i = (i % 3) + 1;
    this.lastRifle = i;
    return `rifle_${i}`;
  }

  private gunshot(key: string, gain: number, send: number, x?: number, z?: number, ref = 16): void {
    const rate = 0.97 + Math.random() * 0.06;
    if (this.play(key, { gain, rate, cat: 'gun', x, z, ref, send, gap: 0.045 })) return;
    if (this.failed.has(key) || !this.buffers.has(key)) this.synthShot(gain, send, x, z, ref);
  }

  private synthShot(gain: number, send: number, x?: number, z?: number, ref = 16): void {
    // procedural fallback when the sample is not available
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = ctx.createGain();
    dest.gain.value = 1;
    let out: AudioNode = dest;
    if (x !== undefined && z !== undefined) {
      const d = Math.hypot(x - this.lx, z - this.lz);
      dest.gain.value = 1 / (1 + Math.pow(d / ref, 1.3));
      if (typeof ctx.createStereoPanner === 'function') {
        const p = ctx.createStereoPanner();
        p.pan.value = d > 0.05 ? Math.max(-1, Math.min(1, ((x - this.lx) * Math.cos(this.lyaw) - (z - this.lz) * Math.sin(this.lyaw)) / d)) : 0;
        dest.connect(p);
        out = p;
      }
    }
    out.connect(this.sfxBus);
    const s = ctx.createGain();
    s.gain.value = send;
    dest.connect(s).connect(this.reverbIn);
    this.burst(dest, gain, 0.22, 'lowpass', 5200, 320, 0.7);
    this.burst(dest, gain * 0.7, 0.05, 'highpass', 2800, 1800, 0.5);
    this.tone(dest, gain * 0.9, 0.14, 160, 45);
    this.burst(dest, gain * 0.25, 0.5, 'lowpass', 900, 180, 0.5, 0.04);
    window.setTimeout(() => {
      try {
        dest.disconnect();
        s.disconnect();
        if (out !== dest) out.disconnect();
      } catch {
        /* already disconnected */
      }
    }, 1200);
  }

  /** Rifle shot. Own shots are full-bodied; others are positioned and distance-filtered. */
  shot(own: boolean, x?: number, z?: number): void {
    this.spikeCombat(own ? 0.42 : 0.25);
    if (own) this.gunshot(this.rifleKey(false), 0.9, 0.6);
    else this.gunshot(this.rifleKey(false), 0.85, 0.7, x, z, 16);
  }

  enemyShot(x: number, z: number): void {
    this.spikeCombat(0.32);
    this.gunshot('rifle_enemy', 0.8, 0.7, x, z, 14);
  }

  /** One stage of the reload (the game calls the three stages as the animation passes them). */
  reload(stage: 'magout' | 'magin' | 'bolt'): void {
    const gain = stage === 'magout' ? 0.55 : stage === 'magin' ? 0.65 : 0.6;
    if (this.play(stage, { gain, rate: 0.98 + Math.random() * 0.04, cat: 'mech', send: 0.18, gap: 0.08 })) return;
    const b = this.sfxBus;
    if (stage === 'magout') this.burst(b, 0.3, 0.05, 'bandpass', 1800, 900, 3);
    else if (stage === 'magin') {
      this.burst(b, 0.4, 0.06, 'bandpass', 1200, 2200, 3);
      this.tone(b, 0.15, 0.04, 240, 120, 'square');
    } else {
      this.burst(b, 0.45, 0.04, 'bandpass', 3000, 1500, 4);
      this.burst(b, 0.3, 0.05, 'bandpass', 1400, 700, 3, 0.06);
    }
  }

  /** Trigger pulled on an empty chamber. */
  dryFire(): void {
    this.burst(this.sfxBus, 0.3, 0.02, 'bandpass', 3000, 2000, 5);
    this.burst(this.sfxBus, 0.16, 0.03, 'bandpass', 900, 600, 3, 0.012);
  }

  /** The magazine just ran dry after a shot. */
  emptyMag(): void {
    this.burst(this.sfxBus, 0.34, 0.05, 'bandpass', 1500, 700, 4);
    this.tone(this.sfxBus, 0.2, 0.09, 190, 90, 'triangle');
  }

  // ------------------------------------------------------------------ movement

  /** Footstep. Without a position it is the local player (surface under the listener); with one it is a remote player. */
  step(sprint: boolean, x?: number, z?: number, quiet = false, y?: number): void {
    const remote = x !== undefined && z !== undefined;
    const surface = remote ? this.surfaceUnder(x!, y ?? this.ly, z!) : this.surfaceUnder();
    const slot = remote ? 'r' : 'l';
    let i = this.lastStep.get(surface + slot) === 1 ? 2 : 1;
    this.lastStep.set(surface + slot, i);
    const key = `step_${surface}_${i}`;
    // tile and other hard floors read a little brighter than poured concrete
    const bright = surface === 'concrete' && !remote && this.surfaceIsTile();
    const gain = (sprint ? 0.62 : 0.42) * (quiet ? 0.5 : 1) * (remote ? 0.5 : 1);
    const rate = (bright ? 1.12 : 1) * (0.94 + Math.random() * 0.12);
    if (this.play(key, { gain, rate, cat: 'step', x, z, ref: 3.5, send: remote ? 0.3 : 0.22, gap: remote ? 0.09 : 0.05 })) return;
    if (this.failed.has(key)) {
      const dest = this.sfxBus;
      this.burst(dest, gain * 0.5, 0.07, 'lowpass', surface === 'metal' ? 2400 : surface === 'gravel' ? 3200 : 900, 220, 1.2);
      this.tone(dest, gain * 0.3, 0.05, 90, 55);
    }
  }

  private surfaceIsTile(): boolean {
    const m = this.map;
    if (!m) return false;
    for (const b of m.boxes) {
      if (this.lx < b.min[0] || this.lx > b.max[0] || this.lz < b.min[2] || this.lz > b.max[2]) continue;
      if (b.max[1] <= this.ly + 0.3 && b.max[1] >= this.ly - 0.6 && /tile/.test(b.mat)) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ feedback

  /** Hit confirmation. `kill` and `headshot` add the kill / headshot layers. */
  hit(kill = false, headshot = false): void {
    this.spikeCombat(kill ? 0.5 : 0.3);
    const b = this.sfxBus;
    if (headshot) {
      this.tone(b, 0.16, 0.16, 2100, 2050, 'sine');
      this.tone(b, 0.1, 0.12, 3150, 3100, 'sine');
      this.burst(b, 0.2, 0.03, 'bandpass', 3600, 2400, 2);
    } else {
      this.burst(b, 0.22, 0.03, 'bandpass', 2200, 1500, 2.5);
      this.tone(b, 0.08, 0.04, 1250, 900, 'triangle');
    }
    if (kill) {
      this.tone(b, 0.2, 0.14, 880, 440, 'triangle', 0.03);
      this.tone(b, 0.22, 0.16, 120, 55, 'sine', 0.03);
      this.burst(b, 0.18, 0.09, 'lowpass', 700, 200, 1, 0.03);
    }
  }

  /** The local player took damage. */
  damage(): void {
    this.spikeCombat(0.45);
    const b = this.sfxBus;
    this.burst(b, 0.55, 0.13, 'lowpass', 520, 110, 1);
    this.tone(b, 0.34, 0.17, 115, 58);
    this.burst(b, 0.12, 0.05, 'bandpass', 1800, 900, 1.5);
  }

  /** The local player went down. */
  death(): void {
    const b = this.sfxBus;
    this.tone(b, 0.5, 1.1, 210, 38, 'sawtooth');
    this.tone(b, 0.4, 1.3, 105, 30, 'sine');
    this.burst(b, 0.4, 0.9, 'lowpass', 900, 90, 0.8);
    this.tone(b, 0.05, 1.8, 3400, 3300, 'sine', 0.1);
  }

  /** Mission success / failure stinger. */
  stinger(result: MatchResult): void {
    const b = this.sfxBus;
    if (result === 'success') {
      this.tone(b, 0.5, 0.9, 73.4, 55, 'sine');
      this.burst(b, 0.2, 0.25, 'lowpass', 300, 80, 0.8);
      this.pad([146.83, 220, 293.66, 369.99, 440], 2.8, 0.11, 500, 2600, 0.12);
      this.pad([293.66, 440, 587.33], 2.4, 0.06, 900, 3200, 0.5, 0.55);
      this.tone(b, 0.1, 1.6, 1174.66, 1174.66, 'sine', 0.6);
    } else {
      this.tone(b, 0.55, 1.2, 55, 36, 'sine');
      this.burst(b, 0.25, 0.4, 'lowpass', 260, 60, 0.8);
      this.pad([73.42, 77.78, 103.83], 3.0, 0.14, 700, 140, 0.08);
      this.tone(b, 0.16, 1.8, 220, 62, 'triangle', 0.15);
    }
  }

  /** Menu / HUD interface ticks (procedural). */
  ui(kind: UiSound): void {
    const b = this.sfxBus;
    switch (kind) {
      case 'hover':
        this.tone(b, 0.035, 0.03, 1500, 1300, 'sine');
        break;
      case 'click':
        this.tone(b, 0.1, 0.06, 920, 620, 'triangle');
        this.burst(b, 0.07, 0.02, 'highpass', 2600, 2000, 1);
        break;
      case 'back':
        this.tone(b, 0.09, 0.08, 620, 400, 'triangle');
        break;
      case 'toggle':
        this.tone(b, 0.07, 0.04, 760, 760, 'sine');
        this.tone(b, 0.07, 0.05, 1140, 1140, 'sine', 0.045);
        break;
      case 'error':
        this.tone(b, 0.1, 0.12, 220, 180, 'square');
        this.tone(b, 0.08, 0.14, 165, 140, 'square', 0.09);
        break;
    }
  }

  /** Legacy one-argument API. Every kind still works; the weapon-related ones use the new samples. */
  click(kind: ClickKind): void {
    switch (kind) {
      case 'magout':
      case 'magin':
      case 'bolt':
        this.reload(kind);
        break;
      case 'light':
        this.burst(this.sfxBus, 0.25, 0.02, 'highpass', 2500, 2000, 1);
        break;
      case 'dry':
        this.dryFire();
        break;
      case 'ui':
        this.ui('click');
        break;
      case 'hit':
        this.hit(false);
        break;
      case 'kill':
        this.hit(true);
        break;
      case 'hurt':
        this.damage();
        break;
      case 'secure':
        this.tone(this.sfxBus, 0.1, 0.12, 520, 780, 'triangle');
        break;
    }
  }

  // ------------------------------------------------------------------ radio

  /**
   * Queue a radio transmission by key (see radio.json). Transmissions never overlap: the line is
   * played now, replaces the current one (urgent / terminal lines), or waits its turn.
   */
  radio(key: string, opts: { priority?: RadioPriority } = {}): void {
    const text = RADIO_LINES[key];
    if (!text || !this.running()) return;
    const now = Date.now();
    if (this.lastRadio.key === key && now - this.lastRadio.at < 6000) return;
    const action = this.queue.request(key, opts.priority ?? RADIO_PRIORITY[key] ?? 1);
    if (action === 'play' || action === 'replaced') {
      this.lastRadio = { key, at: now };
      this.startRadio(key, text);
    }
  }

  /** Objective / event chatter with the default priority for the line. */
  objective(key: string): void {
    this.radio(key);
  }

  /** Mission-start line for a map and mode ('tdm' and 'coop' have their own lines). */
  missionStart(opts: { mapId?: string; mode?: string } = {}): void {
    const profile = profileFor(opts.mapId ?? this.scene);
    const mode = (opts.mode ?? '').toLowerCase();
    const key = mode === 'tdm' ? 'start_tdm' : mode === 'coop' ? 'start_coop' : profile.radioStart;
    if (key) this.radio(key);
  }

  /** Cut the current transmission and drop the queue (used when leaving a match). */
  stopRadio(): void {
    this.queue.clear();
    this.radioToken++;
    this.endRadioVoice();
    this.duckMusic(false);
    this.onRadio({ key: '', text: '', phase: 'end' });
  }

  get radioNow(): string | null {
    return this.queue.current?.key ?? null;
  }

  private endRadioVoice(): void {
    const v = this.radioVoice;
    this.radioVoice = null;
    if (!v) return;
    window.clearTimeout(v.timer);
    try {
      if (v.gain) v.gain.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.03);
      v.src?.stop(this.ctx!.currentTime + 0.15);
    } catch {
      /* already stopped */
    }
  }

  private duckMusic(on: boolean): void {
    if (this.ctx) this.fade(this.duck.gain, on ? DUCK_LEVEL : 1, on ? 0.25 : 0.9);
  }

  private startRadio(key: string, text: string): void {
    const ctx = this.ctx!;
    const token = ++this.radioToken;
    this.endRadioVoice();
    this.duckMusic(true);
    this.onRadio({ key, text, phase: 'start' });
    void this.load(`radio_${key}`).then((buf) => {
      if (token !== this.radioToken) return;
      if (!buf || !this.running()) {
        // no voice file: a squelch and a timed subtitle keep the radio "alive"
        this.burst(this.radioBus, 0.14, 0.14, 'bandpass', 1900, 1200, 1.2);
        this.burst(this.radioBus, 0.1, 0.1, 'bandpass', 1500, 1000, 1.2, Math.min(8, 0.8 + text.length * 0.055));
        const timer = window.setTimeout(() => this.finishRadio(token), Math.min(9000, 900 + text.length * 58));
        this.radioVoice = { src: null, gain: null, timer };
        return;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = 0.95;
      src.connect(gain).connect(this.radioBus);
      const timer = window.setTimeout(() => this.finishRadio(token), (buf.duration + 0.25) * 1000);
      src.onended = () => {
        try {
          gain.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      src.start();
      this.radioVoice = { src, gain, timer };
    });
  }

  private finishRadio(token: number): void {
    if (token !== this.radioToken) return;
    const finished = this.queue.current;
    this.radioVoice = null;
    this.onRadio({ key: finished?.key ?? '', text: finished ? (RADIO_LINES[finished.key] ?? '') : '', phase: 'end' });
    const next = this.queue.next();
    if (next) this.startRadio(next.key, RADIO_LINES[next.key] ?? '');
    else this.duckMusic(false);
  }

  // ------------------------------------------------------------------ diagnostics

  private rms(a: AnalyserNode): number {
    const n = a.fftSize;
    const data = new Uint8Array(n);
    a.getByteTimeDomainData(data);
    let e = 0;
    for (let i = 0; i < n; i++) {
      const v = (data[i]! - 128) / 128;
      e += v * v;
    }
    return Math.sqrt(e / n);
  }

  /** Snapshot of the engine state (used by the browser checks and the debug overlay). */
  debug(): Record<string, unknown> {
    const ctx = this.ctx;
    const loops: Record<string, number> = {};
    for (const [k, l] of this.loops) loops[k] = Number(l.gain.gain.value.toFixed(3));
    return {
      state: ctx?.state ?? 'none',
      unlockAttempts: this.unlockAttempts,
      lastError: this.lastError,
      scene: this.scene,
      profile: this.profile.id,
      reverb: this.reverbId,
      loops,
      musicRms: ctx ? this.rms(this.musicAnalyser) : 0,
      combatHeat: Number(this.combatHeat.toFixed(3)),
      outRms: ctx ? this.rms(this.outAnalyser) : 0,
      duck: ctx ? Number(this.duck.gain.value.toFixed(3)) : 1,
      voices: this.voices.size,
      radio: this.queue.current?.key ?? null,
      radioQueue: this.queue.pending.map((q) => q.key),
      loaded: [...this.buffers.keys()],
      failed: [...this.failed],
      volumes: this.getVolumes(),
      surface: this.surfaceUnder(),
    };
  }
}
