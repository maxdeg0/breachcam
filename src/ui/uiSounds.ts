// Delegated hover / click sounds for every menu (lobby, results, pause, dialogs, touch start screen).
// Hovering is throttled and only fires when the pointer actually enters a new control.
import type { GameAudio } from '../audio/audio';

const CONTROL = 'button, a[href], .btn, .room, summary, [role="button"], input[type="checkbox"]';
const MENU = '#menu, #lobby, #campaign, #results, #pause, #settings, #credits, #touch-start';
const HOVER_GAP_MS = 90;
const SAME_ELEMENT_GAP_MS = 450;
const CLICK_GAP_MS = 40;

export class UiSounds {
  private lastHover = 0;
  private lastClick = 0;
  private lastEl: Element | null = null;
  private lastElAt = 0;

  constructor(private readonly audio: GameAudio) {
    document.addEventListener('mouseover', (e) => this.hover(e.target, false), { passive: true });
    document.addEventListener('focusin', (e) => this.hover(e.target, true), { passive: true });
    document.addEventListener('click', (e) => this.click(e.target), { passive: true });
  }

  private control(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    const el = target.closest<HTMLElement>(CONTROL);
    if (!el || !el.closest(MENU)) return null;
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null;
    return el;
  }

  private hover(target: EventTarget | null, keyboard: boolean): void {
    const el = this.control(target);
    if (!el) return;
    if (keyboard) {
      // only for keyboard focus: a mouse click focuses the button as well and already has its own sound
      try {
        if (!el.matches(':focus-visible')) return;
      } catch {
        /* :focus-visible unsupported: stay quiet */
        return;
      }
    }
    const now = performance.now();
    if (now - this.lastHover < HOVER_GAP_MS) return;
    if (el === this.lastEl && now - this.lastElAt < SAME_ELEMENT_GAP_MS) return;
    this.lastHover = this.lastElAt = now;
    this.lastEl = el;
    this.audio.ui('hover');
  }

  private click(target: EventTarget | null): void {
    const el = this.control(target);
    if (!el) return;
    const now = performance.now();
    if (now - this.lastClick < CLICK_GAP_MS) return;
    this.lastClick = now;
    const kind = el.dataset.sound;
    if (kind === 'back' || kind === 'toggle' || kind === 'error') this.audio.ui(kind);
    else this.audio.ui('click');
  }
}
