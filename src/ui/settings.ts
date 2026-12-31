// Player settings: look sensitivity, master / music / SFX volume, mute and graphics quality.
// Persisted in localStorage under `breachcam.settings.v1` (volumes are mirrored by the audio engine in
// `breachcam.audio.v1`). The same controls are mounted in the Settings dialog and in the pause menu.
import type { AudioVolumes, GameAudio } from '../audio/audio';
import { ICON } from './icons';

export type Quality = 'low' | 'medium' | 'high';

export interface SettingsValues {
  /** Look sensitivity multiplier (1 = default). */
  sensitivity: number;
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  musicMuted: boolean;
  quality: Quality;
}

const KEY = 'breachcam.settings.v1';
const QUALITIES: Quality[] = ['low', 'medium', 'high'];
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const pct = (v: number): string => String(Math.round(v * 100));

const CONTROLS: [string, string[]][] = [
  ['MOVE', ['W', 'A', 'S', 'D']],
  ['SPRINT', ['SHIFT']],
  ['CROUCH', ['C']],
  ['FIRE', ['LMB']],
  ['AIM', ['RMB']],
  ['RELOAD', ['R']],
  ['FLASHLIGHT', ['F']],
  ['SECURE HOSTAGE', ['E']],
  ['SCOREBOARD', ['TAB']],
  ['RELEASE MOUSE', ['ESC']],
];

export class Settings {
  /** Called whenever a value changes (the app pushes it into the game). */
  onChange: (v: SettingsValues) => void = () => {};
  private readonly values: SettingsValues;
  private readonly syncers: ((v: SettingsValues) => void)[] = [];
  private readonly muteButtons: HTMLButtonElement[] = [];
  private readonly musicMuteButtons: HTMLButtonElement[] = [];

  constructor(private readonly audio: GameAudio) {
    const a = audio.getVolumes();
    this.values = { sensitivity: 1, master: a.master, music: a.music, sfx: a.sfx, muted: a.muted, musicMuted: !!a.musicMuted, quality: 'high' };
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw) as Partial<SettingsValues>;
        if (typeof s.sensitivity === 'number' && Number.isFinite(s.sensitivity)) this.values.sensitivity = clamp(s.sensitivity, 0.2, 3);
        if (typeof s.master === 'number' && Number.isFinite(s.master)) this.values.master = clamp(s.master, 0, 1);
        if (typeof s.music === 'number' && Number.isFinite(s.music)) this.values.music = clamp(s.music, 0, 1);
        if (typeof s.sfx === 'number' && Number.isFinite(s.sfx)) this.values.sfx = clamp(s.sfx, 0, 1);
        if (typeof s.muted === 'boolean') this.values.muted = s.muted;
        if (typeof s.musicMuted === 'boolean') this.values.musicMuted = s.musicMuted;
        if (s.quality && (QUALITIES as string[]).includes(s.quality)) this.values.quality = s.quality;
      }
    } catch {
      /* storage may be blocked: defaults */
    }
    audio.setVolumes({ master: this.values.master, music: this.values.music, sfx: this.values.sfx, muted: this.values.muted, musicMuted: this.values.musicMuted });
  }

  get(): SettingsValues {
    return { ...this.values };
  }

  set(patch: Partial<SettingsValues>): void {
    const v = this.values;
    if (typeof patch.sensitivity === 'number' && Number.isFinite(patch.sensitivity)) v.sensitivity = clamp(patch.sensitivity, 0.2, 3);
    if (typeof patch.master === 'number' && Number.isFinite(patch.master)) v.master = clamp(patch.master, 0, 1);
    if (typeof patch.music === 'number' && Number.isFinite(patch.music)) v.music = clamp(patch.music, 0, 1);
    if (typeof patch.sfx === 'number' && Number.isFinite(patch.sfx)) v.sfx = clamp(patch.sfx, 0, 1);
    if (typeof patch.muted === 'boolean') v.muted = patch.muted;
    if (typeof patch.musicMuted === 'boolean') v.musicMuted = patch.musicMuted;
    if (patch.quality && (QUALITIES as string[]).includes(patch.quality)) v.quality = patch.quality;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(v));
    } catch {
      /* storage may be blocked */
    }
    this.audio.setVolumes({ master: v.master, music: v.music, sfx: v.sfx, muted: v.muted, musicMuted: v.musicMuted });
    this.sync();
    this.onChange(this.get());
  }

  /** Render the controls into `host` (empties it). `prefix` keeps element ids unique per screen. */
  mount(host: HTMLElement, prefix: string): void {
    const slider = (id: string, label: string, min: number, max: number, step: number): string =>
      `<div class="set-row"><label for="${prefix}-${id}">${label}</label><input id="${prefix}-${id}" type="range" min="${min}" max="${max}" step="${step}" /><output id="${prefix}-${id}-v" for="${prefix}-${id}"></output></div>`;
    host.innerHTML = `
      <div class="set" role="group" aria-label="Settings">
        <section class="set-sec">
          <h3 class="lbl">GAMEPLAY</h3>
          ${slider('sens', 'LOOK SENSITIVITY', 20, 300, 5)}
        </section>
        <section class="set-sec">
          <h3 class="lbl">AUDIO</h3>
          ${slider('master', 'MASTER', 0, 100, 1)}
          ${slider('music', 'MUSIC', 0, 100, 1)}
          ${slider('sfx', 'SFX', 0, 100, 1)}
          <button type="button" class="btn ghost set-music-mute" aria-pressed="false"></button>
          <button type="button" class="btn ghost set-mute" aria-pressed="false"></button>
        </section>
        <section class="set-sec">
          <h3 class="lbl">GRAPHICS</h3>
          <div class="seg" role="radiogroup" aria-label="Graphics quality">
            ${QUALITIES.map((q) => `<label class="seg-opt"><input type="radio" name="${prefix}-quality" value="${q}" /><span>${q.toUpperCase()}</span></label>`).join('')}
          </div>
          <p class="set-note">Resolution scale and shadow detail. Lower it if the feed stutters.</p>
        </section>
        <section class="set-sec">
          <h3 class="lbl">CONTROLS</h3>
          <dl class="keys">${CONTROLS.map(([label, keys]) => `<div><dt>${label}</dt><dd>${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</dd></div>`).join('')}</dl>
          <p class="set-note">Touch: left stick moves (double-tap and hold to sprint) · drag the right side to look · FIRE, AIM, RELOAD, CROUCH, LIGHT and RESCUE on the right.</p>
        </section>
      </div>`;
    const q = <T extends HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
    const range = (id: string, get: (v: SettingsValues) => number, apply: (n: number) => void, fmt: (n: number) => string): void => {
      const input = q<HTMLInputElement>(`#${prefix}-${id}`);
      const out = q<HTMLOutputElement>(`#${prefix}-${id}-v`);
      input.addEventListener('input', () => {
        apply(Number(input.value));
        out.textContent = fmt(Number(input.value));
        input.setAttribute('aria-valuetext', fmt(Number(input.value)));
      });
      input.addEventListener('change', () => this.audio.ui('click'));
      this.syncers.push((v) => {
        input.value = String(Math.round(get(v) * 100));
        out.textContent = fmt(Number(input.value));
        input.setAttribute('aria-valuetext', fmt(Number(input.value)));
      });
    };
    range('sens', (v) => v.sensitivity, (n) => this.set({ sensitivity: n / 100 }), (n) => `${(n / 100).toFixed(2)}×`);
    range('master', (v) => v.master, (n) => this.set({ master: n / 100 }), (n) => `${n}%`);
    range('music', (v) => v.music, (n) => this.set({ music: n / 100 }), (n) => `${n}%`);
    range('sfx', (v) => v.sfx, (n) => this.set({ sfx: n / 100 }), (n) => `${n}%`);
    for (const radio of host.querySelectorAll<HTMLInputElement>(`input[name="${prefix}-quality"]`)) {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.audio.ui('toggle');
          this.set({ quality: radio.value as Quality });
        }
      });
    }
    this.syncers.push((v) => {
      for (const radio of host.querySelectorAll<HTMLInputElement>(`input[name="${prefix}-quality"]`)) radio.checked = radio.value === v.quality;
    });
    const musicMute = q<HTMLButtonElement>('.set-music-mute');
    musicMute.addEventListener('click', () => this.toggleMusicMute());
    this.musicMuteButtons.push(musicMute);
    const mute = q<HTMLButtonElement>('.set-mute');
    mute.addEventListener('click', () => this.toggleMute());
    this.muteButtons.push(mute);
    this.sync();
  }

  /** Turn a header button into a mute toggle (icon, label and aria-pressed follow the stored state). */
  bindMute(button: HTMLButtonElement): void {
    button.addEventListener('click', () => this.toggleMute());
    this.muteButtons.push(button);
    this.sync();
  }

  private toggleMute(): void {
    this.audio.ui('toggle');
    this.set({ muted: !this.values.muted });
  }

  private toggleMusicMute(): void {
    this.audio.ui('toggle');
    this.set({ musicMuted: !this.values.musicMuted });
  }

  private sync(): void {
    const v = this.values;
    for (const fn of this.syncers) fn(v);
    for (const b of this.musicMuteButtons) {
      b.setAttribute('aria-pressed', String(v.musicMuted));
      b.innerHTML = `${v.musicMuted ? ICON.mute : ICON.sound}<span>${v.musicMuted ? 'UNMUTE MUSIC' : 'MUTE MUSIC'}</span>`;
    }
    for (const b of this.muteButtons) {
      const wide = b.classList.contains('set-mute');
      b.setAttribute('aria-pressed', String(v.muted));
      b.innerHTML = `${v.muted ? ICON.mute : ICON.sound}<span>${v.muted ? (wide ? 'UNMUTE AUDIO' : 'MUTED') : wide ? 'MUTE ALL AUDIO' : 'AUDIO'}</span>`;
    }
  }
}

export type { AudioVolumes };
