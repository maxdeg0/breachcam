// Procedural impulse responses for the convolution reverb: one acoustic space per map type.
// Built once per AudioContext from a seeded PRNG, so no IR files are shipped.
import { mulberry32 } from '../../shared/math';
import type { ReverbId } from '../../shared/audio/scenes';

export interface ReverbSpec {
  /** IR length in seconds. */
  seconds: number;
  /** RT60 of the diffuse tail. */
  t60: number;
  preDelay: number;
  /** Low-pass cutoff (Hz) at the start / end of the tail: highs die first. */
  bright: number;
  dark: number;
  /** Level of the diffuse tail relative to the discrete reflections. */
  tail: number;
  /** Discrete early reflections: [delay s, gain]. */
  early: [number, number][];
  /** Flutter echo between parallel walls (metal halls). */
  flutter?: { period: number; count: number; gain: number };
  /** Decaying inharmonic modes (ringing sheet metal). */
  ring?: [number, number][];
  /** Distinct slap-back echoes (open air, distant walls). */
  echoes?: [number, number][];
}

export const REVERBS: Record<Exclude<ReverbId, 'none'>, ReverbSpec> = {
  // small rooms with furniture: short, dense, dark
  apartment: {
    seconds: 0.9,
    t60: 0.55,
    preDelay: 0.004,
    bright: 6500,
    dark: 1400,
    tail: 0.5,
    early: [[0.007, 0.9], [0.013, 0.7], [0.019, 0.55], [0.027, 0.4], [0.036, 0.3]],
  },
  // long, bright, ringing steel hall
  warehouse: {
    seconds: 3.6,
    t60: 3.1,
    preDelay: 0.012,
    bright: 9000,
    dark: 2200,
    tail: 0.75,
    early: [[0.021, 0.8], [0.043, 0.7], [0.068, 0.6], [0.097, 0.5], [0.131, 0.42]],
    flutter: { period: 0.031, count: 14, gain: 0.5 },
    ring: [[311, 0.1], [467, 0.08], [733, 0.06], [1103, 0.045], [1697, 0.03]],
  },
  // open yard: almost no diffuse field, a few slap-backs off the perimeter walls
  outdoor: {
    seconds: 2.0,
    t60: 1.3,
    preDelay: 0.03,
    bright: 3800,
    dark: 900,
    tail: 0.14,
    early: [[0.06, 0.35], [0.11, 0.25]],
    echoes: [[0.21, 0.6], [0.47, 0.42], [0.83, 0.28], [1.27, 0.16]],
  },
};

/** Build a stereo impulse response with unit energy per channel. */
export function buildImpulse(ctx: BaseAudioContext, spec: ReverbSpec, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(spec.seconds * sr));
  const buf = ctx.createBuffer(2, n, sr);
  const pre = Math.floor(spec.preDelay * sr);
  for (let ch = 0; ch < 2; ch++) {
    const rnd = mulberry32(seed + ch * 7919);
    const d = buf.getChannelData(ch);
    const tail = new Float32Array(n);
    const white = new Float32Array(n);
    for (let i = 0; i < n; i++) white[i] = rnd() * 2 - 1;
    // diffuse tail: noise through a one-pole low-pass whose cutoff falls as the level decays
    let y = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const fc = spec.dark + (spec.bright - spec.dark) * Math.exp((-3 * t) / spec.t60);
      y += (1 - Math.exp((-2 * Math.PI * fc) / sr)) * (white[i]! - y);
      tail[i] = y * Math.exp((-6.908 * t) / spec.t60);
    }
    const tap = (delay: number, gain: number, width: number): void => {
      const at = pre + Math.floor((delay + ch * 0.00037) * sr);
      for (let k = 0; k < width && at + k < n; k++) d[at + k]! += gain * (k % 2 === 0 ? 1 : -0.6) * (1 - k / width) * (0.7 + 0.3 * rnd());
    };
    for (const [delay, gain] of spec.early) tap(delay, gain * 0.5, 4);
    if (spec.flutter) {
      const f = spec.flutter;
      for (let k = 1; k <= f.count; k++) tap(f.period * k, f.gain * Math.exp(-k * 0.3) * (k % 2 === ch ? 1 : 0.6), 3);
    }
    if (spec.ring) {
      for (const [freq, gain] of spec.ring) {
        const ph = rnd() * Math.PI * 2;
        const decay = 6.908 / (spec.t60 * 0.55);
        for (let i = pre; i < n; i++) {
          const t = (i - pre) / sr;
          d[i]! += gain * 0.35 * Math.sin(2 * Math.PI * freq * t + ph) * Math.exp(-decay * t);
        }
      }
    }
    if (spec.echoes) {
      for (const [delay, gain] of spec.echoes) {
        const at = pre + Math.floor((delay + ch * 0.004) * sr);
        const w = Math.floor(0.022 * sr);
        let lp = 0;
        for (let k = 0; k < w && at + k < n; k++) {
          lp += 0.28 * (white[(k * 7 + ch * 13) % n]! - lp);
          d[at + k]! += gain * 0.5 * lp * Math.sin((Math.PI * k) / w) ** 2;
        }
      }
    }
    // balance: the diffuse tail carries `tail` × the energy of the discrete reflections
    let ed = 0;
    let et = 0;
    for (let i = 0; i < n; i++) {
      ed += d[i]! * d[i]!;
      et += tail[i]! * tail[i]!;
    }
    const k = ed > 0 && et > 0 ? Math.sqrt((spec.tail * ed) / et) : 0;
    let e = 0;
    for (let i = 0; i < n; i++) {
      d[i]! += tail[i]! * k;
      e += d[i]! * d[i]!;
    }
    const s = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < n; i++) d[i] = d[i]! * s;
  }
  return buf;
}
