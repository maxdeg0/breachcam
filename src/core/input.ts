function detectTouch(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return navigator.maxTouchPoints > 0 && (coarse || mobile);
}

// Keyboard + mouse with PointerLock. `fakeLock` (URL ?nolock=1) lets automation drive the game
// without a real pointer lock.
export class Input {
  private readonly keys = new Set<string>();
  private readonly hits = new Set<string>();
  private readonly mouseHits = new Set<number>();
  private readonly buttons = new Set<number>();
  private readonly touchKeys = new Set<string>();
  private readonly touchButtons = new Set<number>();
  readonly isTouch = detectTouch();
  touchActive = false;
  dx = 0;
  dy = 0;
  locked = false;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly fakeLock = false,
  ) {
    this.locked = fakeLock;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || (this.locked && (e.code === 'Space' || e.code.startsWith('Arrow')))) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.hits.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.buttons.clear();
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked || this.isTouch) return;
      e.preventDefault();
      this.buttons.add(e.button);
      this.mouseHits.add(e.button);
    });
    document.addEventListener('mouseup', (e) => this.buttons.delete(e.button));
    document.addEventListener('mousemove', (e) => {
      if (!this.locked || this.isTouch) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('contextmenu', (e) => {
      if (this.locked) e.preventDefault();
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.fakeLock || this.isTouch) return;
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.buttons.clear();
      this.onLockChange(this.locked);
    });
  }

  lock(): void {
    if (this.isTouch) return;
    if (this.fakeLock || document.pointerLockElement === this.canvas) return;
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch {
      /* pointer lock unavailable */
    }
  }

  unlock(): void {
    if (this.isTouch) {
      this.locked = false;
      this.touchActive = false;
      this.clearTouch();
      return;
    }
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  down(code: string): boolean {
    return this.keys.has(code) || this.touchKeys.has(code);
  }

  /** True once per key press. */
  hit(code: string): boolean {
    return this.hits.has(code);
  }

  mouseDown(button: number): boolean {
    return this.buttons.has(button) || this.touchButtons.has(button) || (this.isTouch && button === 0 && this.mouseHits.has(0));
  }

  mouseHit(button: number): boolean {
    return this.mouseHits.has(button);
  }

  setTouchKey(code: string, down: boolean): void {
    if (down) {
      if (!this.touchKeys.has(code)) this.hits.add(code);
      this.touchKeys.add(code);
    } else this.touchKeys.delete(code);
  }

  setTouchButton(button: number, down: boolean): void {
    if (down) {
      this.touchButtons.add(button);
      this.mouseHits.add(button);
    } else this.touchButtons.delete(button);
  }

  clearTouch(): void {
    this.touchKeys.clear();
    this.touchButtons.clear();
  }

  /** Clear one-shot input between simulation substeps. */
  consumeStep(): void {
    this.endFrame();
  }

  endFrame(): void {
    this.hits.clear();
    this.mouseHits.clear();
    this.dx = 0;
    this.dy = 0;
  }
}
