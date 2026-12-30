// Short fade through black around heavy scene changes (map switches), so a new level never pops in.
export class Veil {
  private busy = false;

  constructor(private readonly root: HTMLElement) {}

  /** Fade out, run `fn` (the heavy work), fade back in. Instant when the user asked for reduced motion. */
  run(fn: () => void, label = ''): void {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (reduced || this.busy) {
      fn();
      return;
    }
    this.busy = true;
    this.root.querySelector('.veil-label')!.textContent = label;
    this.root.classList.add('on');
    window.setTimeout(() => {
      try {
        fn();
      } finally {
        window.setTimeout(() => {
          this.root.classList.remove('on');
          this.busy = false;
        }, 120);
      }
    }, 260);
  }
}
