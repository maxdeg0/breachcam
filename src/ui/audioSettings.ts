// Music / SFX volume sliders and mute, mounted in several places (Settings, pause menu, lobby header).
import type { AudioVolumes, GameAudio } from '../audio/audio';

const pct = (v: number): string => String(Math.round(v * 100));

export class AudioSettings {
  private readonly syncers: ((v: AudioVolumes) => void)[] = [];
  private readonly muteButtons: HTMLButtonElement[] = [];

  constructor(private readonly audio: GameAudio) {
    audio.onVolumes = (v) => this.sync(v);
  }

  /** Render the sliders + mute button into `host` (empties it). `prefix` keeps element ids unique. */
  mount(host: HTMLElement, prefix: string): void {
    host.innerHTML = `
      <div class="aud" role="group" aria-label="Audio settings">
        <div class="aud-row"><label for="${prefix}-music">MUSIC</label><input id="${prefix}-music" type="range" min="0" max="100" step="1" /><output id="${prefix}-music-v" for="${prefix}-music"></output></div>
        <div class="aud-row"><label for="${prefix}-sfx">SFX</label><input id="${prefix}-sfx" type="range" min="0" max="100" step="1" /><output id="${prefix}-sfx-v" for="${prefix}-sfx"></output></div>
        <button type="button" class="btn ghost aud-mute" aria-pressed="false">MUTE ALL AUDIO</button>
      </div>`;
    const music = host.querySelector<HTMLInputElement>(`#${prefix}-music`)!;
    const sfx = host.querySelector<HTMLInputElement>(`#${prefix}-sfx`)!;
    const musicOut = host.querySelector<HTMLOutputElement>(`#${prefix}-music-v`)!;
    const sfxOut = host.querySelector<HTMLOutputElement>(`#${prefix}-sfx-v`)!;
    const mute = host.querySelector<HTMLButtonElement>('.aud-mute')!;
    music.addEventListener('input', () => this.audio.setVolumes({ music: Number(music.value) / 100 }));
    sfx.addEventListener('input', () => this.audio.setVolumes({ sfx: Number(sfx.value) / 100 }));
    for (const el of [music, sfx]) el.addEventListener('change', () => this.audio.ui('click'));
    mute.addEventListener('click', () => {
      this.audio.setVolumes({ muted: !this.audio.getVolumes().muted });
      this.audio.ui('toggle');
    });
    this.muteButtons.push(mute);
    this.syncers.push((v) => {
      music.value = pct(v.music);
      sfx.value = pct(v.sfx);
      musicOut.textContent = pct(v.music);
      sfxOut.textContent = pct(v.sfx);
      music.setAttribute('aria-valuetext', `${pct(v.music)} percent`);
      sfx.setAttribute('aria-valuetext', `${pct(v.sfx)} percent`);
    });
    this.sync();
  }

  /** Turn a button into a mute toggle (label + aria-pressed follow the stored state). */
  bindMute(button: HTMLButtonElement): void {
    button.addEventListener('click', () => {
      this.audio.setVolumes({ muted: !this.audio.getVolumes().muted });
      this.audio.ui('toggle');
    });
    this.muteButtons.push(button);
    this.sync();
  }

  private sync(v: AudioVolumes = this.audio.getVolumes()): void {
    for (const fn of this.syncers) fn(v);
    for (const b of this.muteButtons) {
      b.setAttribute('aria-pressed', String(v.muted));
      b.textContent = b.classList.contains('aud-mute') ? (v.muted ? 'UNMUTE AUDIO' : 'MUTE ALL AUDIO') : v.muted ? 'AUDIO MUTED' : 'AUDIO ON';
    }
  }
}
