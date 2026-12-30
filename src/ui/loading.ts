// Loading / deployment screen: the map still, its name in oversized type, the operation details, a field
// note and a progress bar. Shown from the moment a match is requested until the feed goes live.
import { ICON } from './icons';

const TIPS = [
  'The weapon light is the only light you control. F toggles it — and every operator can see it.',
  'Crouch before you fire. A tighter group puts rounds on target at corridor range.',
  'Sprint is loud. Hostiles hear footsteps and come looking; walk to stay quiet.',
  'Aim down sights for accuracy, but the holo sight hides the crosshair — trust the reticle.',
  'Reload behind cover. The bolt release is the slow part.',
  'In co-op, call the room before you stack on a door. Two guns through one doorway beat one.',
  'Hostages are secured by holding E. Keep your eyes on the corners while the bar fills.',
  'A flashing red bodycam frame means you are hurt: find cover, then find a medkit.',
  'Team deathmatch: first to the kill limit. Bots fill empty slots, so a full squad is always four.',
  'The compass marker points at the hostage, then at the extraction point. Follow the amber diamond.',
];

export interface LoadingInfo {
  mapId: string;
  /** Small label above the title, e.g. "TEAM DEATHMATCH". */
  kicker: string;
  title: string;
  /** Operation details: label / value pairs. */
  lines: [string, string][];
}

export class Loading {
  private readonly el: Record<string, HTMLElement> = {};
  private timer = 0;
  private tip = TIPS.length - 1;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="ld-bg" id="ld-bg"></div>
      <div class="ld-shade"></div>
      <div class="ld-top">
        <div class="brand">BREACH<b>CAM</b></div>
        <div class="lbl">${ICON.server}<span>NODE.JS SESSION SERVER</span></div>
      </div>
      <div class="ld-main">
        <div class="lbl ld-kicker" id="ld-kicker"></div>
        <h1 class="ld-title" id="ld-title"></h1>
        <div class="ld-lines" id="ld-lines"></div>
        <div class="ld-tip"><span class="lbl">FIELD NOTE</span><p id="ld-tip"></p></div>
      </div>
      <div class="ld-foot">
        <div class="ld-count" id="ld-count"></div>
        <div class="ld-bar" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" id="ld-bar"><i id="ld-fill"></i></div>
        <div class="ld-meta"><span id="ld-label">STAND BY</span><span id="ld-pct">0%</span></div>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="ld-"]')) this.el[n.id.slice(3)] = n;
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  show(info: LoadingInfo): void {
    window.clearTimeout(this.timer);
    this.tip = (this.tip + 1 + Math.floor(Math.random() * (TIPS.length - 1))) % TIPS.length;
    this.el.bg!.style.backgroundImage = `url(/assets/maps/${info.mapId}.jpg)`;
    this.el.kicker!.textContent = info.kicker;
    this.el.title!.textContent = info.title;
    this.el.lines!.innerHTML = info.lines.map(([k, v]) => `<div><i>${k}</i><b>${v}</b></div>`).join('');
    this.el.tip!.textContent = TIPS[this.tip]!;
    this.el.count!.textContent = '';
    this.el.count!.classList.remove('on');
    this.setProgress(0.06, 'STAND BY');
    this.root.classList.remove('hidden');
    this.root.classList.remove('out');
  }

  /** `p` in 0..1. The bar eases to it; the label is the current step. */
  setProgress(p: number, label: string): void {
    const v = Math.max(0, Math.min(1, p));
    this.el.fill!.style.width = `${(v * 100).toFixed(1)}%`;
    this.el.pct!.textContent = `${Math.round(v * 100)}%`;
    this.el.label!.textContent = label;
    this.el.bar!.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  }

  /** The server's pre-match countdown, shown beside the progress bar. */
  setCountdown(n: number | null): void {
    const c = this.el.count!;
    c.classList.toggle('on', n !== null);
    if (n !== null) c.textContent = n > 0 ? String(n) : 'GO';
  }

  hide(delay = 0): void {
    if (!this.isOpen) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.root.classList.add('out');
      this.timer = window.setTimeout(() => this.root.classList.add('hidden'), 450);
    }, delay);
  }
}
