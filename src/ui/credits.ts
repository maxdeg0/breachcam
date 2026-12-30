// In-game credits. Kept in step with CREDITS.md (test:slice fails if an audio file or font is uncredited).
export interface CreditSection {
  title: string;
  items: string[];
}

export const CREDITS: CreditSection[] = [
  {
    title: 'Audio — music, ambience and sound effects',
    items: [
      'The menu and combat themes, the three map ambiences, gunshots, reload foley and footsteps are original works synthesized for BREACHCAM by scripts/make_audio.py (NumPy / SciPy, encoded to MP3 with FFmpeg). No third-party samples or recordings are used.',
      'Interface ticks, hit / kill / damage / death feedback and the mission stingers are synthesized live in the browser (Web Audio).',
    ],
  },
  {
    title: 'Audio — radio voice',
    items: [
      'Radio transmissions are synthetic speech generated with Microsoft Edge neural text-to-speech (voice en-US-GuyNeural) through the open-source edge-tts client, then band-limited and mixed with radio noise by scripts/make_audio.py. They are not recordings of a real person.',
      "The voice is provided by Microsoft's online TTS service. No licence for the generated audio is claimed here — see Microsoft's service terms and the edge-tts project (https://github.com/rany2/edge-tts) for their terms.",
    ],
  },
  {
    title: 'Fonts',
    items: [
      'Bebas Neue, Barlow Condensed, Barlow and IBM Plex Mono are bundled with the game (public/assets/fonts) under the SIL Open Font License 1.1.',
      'Bebas Neue — Ryoichi Tsunekawa (Dharma Type). Barlow and Barlow Condensed — Jeremy Tribby (The Barlow Project Authors). IBM Plex Mono — IBM Corp.',
      'The licence texts ship next to the font files (OFL-*.txt); the full list is in CREDITS.md.',
    ],
  },
  {
    title: '3D models, textures and HDRI',
    items: [
      'Poly Haven — CC0 textures, HDRI and models.',
      'three.js examples — Soldier.glb (an Adobe Mixamo character as distributed with three.js; not CC0).',
      'Poly Pizza — CC-BY 3.0: "Scar-H" by Kristian M, "Rigged Fps Arms" by J-Toastie (both modified).',
      'Tripo 3D — AI-generated models for characters and props.',
      'The full per-asset list is in CREDITS.md in the repository.',
    ],
  },
  {
    title: 'Software',
    items: ['three.js (MIT) · Express (MIT) · ws (MIT)'],
  },
];

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Fill a container with the credits sections. */
export function mountCredits(host: HTMLElement): void {
  host.innerHTML = CREDITS.map((s) => `<section><h3>${esc(s.title)}</h3>${s.items.map((i) => `<p>${esc(i)}</p>`).join('')}</section>`).join('');
}
