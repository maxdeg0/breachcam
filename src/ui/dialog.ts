// Accessible modal overlay: focus moves in on open, Tab is trapped, Escape / backdrop click closes,
// and focus returns to the opener.
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export class Dialog {
  private opener: HTMLElement | null = null;

  constructor(private readonly root: HTMLElement) {
    root.addEventListener('keydown', (e) => this.onKey(e));
    root.addEventListener('click', (e) => {
      if (e.target === root) this.close();
    });
    for (const b of root.querySelectorAll<HTMLElement>('[data-close]')) b.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  /** `trigger` is the control that opened the dialog (falls back to the focused element). */
  open(trigger?: HTMLElement | null): void {
    if (this.isOpen) return;
    this.opener = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    this.root.classList.remove('hidden');
    const first = this.root.querySelector<HTMLElement>('[data-autofocus]') ?? this.root.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.classList.add('hidden');
    this.opener?.focus();
    this.opener = null;
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...this.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !this.root.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }
}
