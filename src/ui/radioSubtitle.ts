// Radio subtitle: a small caption shown while a transmission plays (also read by screen readers).
import type { RadioEvent } from '../audio/audio';

export class RadioSubtitle {
  private readonly el: HTMLDivElement;
  private readonly text: HTMLSpanElement;
  private timer = 0;

  constructor() {
    const el = (this.el = document.createElement('div'));
    el.id = 'radio-sub';
    el.className = 'hidden';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-atomic', 'true');
    el.innerHTML =
      '<span class="rs-wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="rs-tag">CONTROL</span><span class="rs-text"></span>';
    this.text = el.querySelector<HTMLSpanElement>('.rs-text')!;
    document.body.append(el);
  }

  update(ev: RadioEvent): void {
    window.clearTimeout(this.timer);
    if (ev.phase === 'start' && ev.text) {
      this.text.textContent = ev.text;
      this.el.classList.remove('hidden');
      this.el.classList.remove('on');
      void this.el.offsetWidth; // restart the entrance animation
      this.el.classList.add('on');
    } else {
      // keep the caption readable for a moment after the voice ends
      this.timer = window.setTimeout(() => this.el.classList.add('hidden'), 350);
    }
  }
}
