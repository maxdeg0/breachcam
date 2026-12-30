// Procedural WebAudio: no sample files. Gunshots, footsteps, reload clicks, fixture hum, UI ticks.
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lx = 0;
  private lz = 0;
  private lyaw = 0;
  muted = false;

  /** Must be called from a user gesture at least once. */
  resume(): void {
    try {
      this.resumeContext();
    } catch {
      // Continue without audio if initialization fails.
    }
  }

  private resumeContext(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.startAmbience();
    }
    if (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') {
      // Audio is optional: keep the game running if the browser cannot start an audio device.
      void this.ctx.resume().catch(() => {});
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.7;
  }

  setListener(x: number, z: number, yaw: number): void {
    this.lx = x;
    this.lz = z;
    this.lyaw = yaw;
  }

  private out(x?: number, z?: number, ref = 6): { node: AudioNode; gain: number } | null {
    if (!this.ctx || !this.master) return null;
    if (x === undefined || z === undefined) return { node: this.master, gain: 1 };
    const dx = x - this.lx;
    const dz = z - this.lz;
    const d = Math.hypot(dx, dz);
    const gain = 1 / (1 + (d / ref) * (d / ref));
    // right vector of the listener: (cos yaw, 0, -sin yaw)
    const pan = d < 0.01 ? 0 : Math.max(-1, Math.min(1, ((dx * Math.cos(this.lyaw) - dz * Math.sin(this.lyaw)) / d) * 0.8));
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.master);
    return { node: p, gain };
  }

  private burst(node: AudioNode, gain: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q = 0.8, delay = 0): void {
    const ctx = this.ctx!;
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
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private tone(node: AudioNode, gain: number, dur: number, f0: number, f1: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx!;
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
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Rifle shot. Own shots are full-bodied; others are distance-filtered. */
  shot(own: boolean, x?: number, z?: number): void {
    const o = this.out(x, z, 9);
    if (!o) return;
    const far = own ? 0 : Math.min(1, Math.hypot((x ?? 0) - this.lx, (z ?? 0) - this.lz) / 25);
    const v = o.gain * (own ? 0.9 : 0.8);
    this.burst(o.node, v, 0.22, 'lowpass', 5200 * (1 - 0.75 * far), 320, 0.7);
    this.burst(o.node, v * 0.7, 0.05, 'highpass', 2800, 1800, 0.5);
    this.tone(o.node, v * 0.9, 0.14, 160, 45);
    this.burst(o.node, v * 0.25, 0.5, 'lowpass', 900, 180, 0.5, 0.04); // room tail
  }

  enemyShot(x: number, z: number): void {
    const o = this.out(x, z, 9);
    if (!o) return;
    this.burst(o.node, o.gain * 0.7, 0.2, 'lowpass', 2600, 260, 0.8);
    this.tone(o.node, o.gain * 0.5, 0.12, 120, 40);
  }

  step(sprint: boolean, x?: number, z?: number): void {
    const o = this.out(x, z, 3);
    if (!o) return;
    this.burst(o.node, o.gain * (sprint ? 0.22 : 0.14), 0.07, 'lowpass', 900, 220, 1.2);
    this.tone(o.node, o.gain * 0.1, 0.05, 90, 55);
  }

  click(kind: 'magout' | 'magin' | 'bolt' | 'light' | 'dry' | 'ui' | 'hit' | 'kill' | 'hurt' | 'secure'): void {
    const o = this.out();
    if (!o) return;
    switch (kind) {
      case 'magout':
        this.burst(o.node, 0.3, 0.05, 'bandpass', 1800, 900, 3);
        break;
      case 'magin':
        this.burst(o.node, 0.4, 0.06, 'bandpass', 1200, 2200, 3);
        this.tone(o.node, 0.15, 0.04, 240, 120, 'square');
        break;
      case 'bolt':
        this.burst(o.node, 0.45, 0.04, 'bandpass', 3000, 1500, 4);
        this.burst(o.node, 0.3, 0.05, 'bandpass', 1400, 700, 3, 0.06);
        break;
      case 'light':
        this.burst(o.node, 0.25, 0.02, 'highpass', 2500, 2000, 1);
        break;
      case 'dry':
        this.burst(o.node, 0.25, 0.02, 'bandpass', 2600, 1800, 5);
        break;
      case 'ui':
        this.tone(o.node, 0.08, 0.05, 880, 660, 'square');
        break;
      case 'hit':
        this.tone(o.node, 0.12, 0.04, 1400, 900, 'square');
        break;
      case 'kill':
        this.tone(o.node, 0.16, 0.09, 700, 1400, 'triangle');
        break;
      case 'hurt':
        this.burst(o.node, 0.5, 0.12, 'lowpass', 500, 120, 1);
        this.tone(o.node, 0.3, 0.15, 110, 60);
        break;
      case 'secure':
        this.tone(o.node, 0.1, 0.12, 520, 780, 'triangle');
        break;
    }
  }

  private startAmbience(): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 140;
    const g = ctx.createGain();
    g.gain.value = 0.12;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 100;
    const hf = ctx.createBiquadFilter();
    hf.type = 'bandpass';
    hf.frequency.value = 2400;
    hf.Q.value = 6;
    const hg = ctx.createGain();
    hg.gain.value = 0.006;
    hum.connect(hf).connect(hg).connect(this.master!);
    hum.start();
  }
}
