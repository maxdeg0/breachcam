import type { Input } from './input';

// Touch-only controls. Desktop mouse and keyboard handling remains in Input.
export class TouchControls {
  private readonly root = document.createElement('div');
  private readonly overlay = document.createElement('button');
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private joyId: number | null = null;
  private lookId: number | null = null;
  private lookX = 0;
  private lookY = 0;
  private running = false;
  private lastJoyTap = -1000;
  private joySprint = false;
  onStart: () => void = () => {};
  /** MENU button (shows the pause overlay with the audio settings). */
  onMenu: () => void = () => {};

  constructor(private readonly input: Input) {
    this.root.id = 'touch-controls';
    this.root.className = 'hidden';
    this.root.innerHTML = [
      '<div id="touch-look" aria-label="Drag to look"></div>',
      '<div id="touch-joy" aria-label="Move"><div id="touch-knob"></div></div>',
      '<div class="touch-actions">',
      '<button type="button" data-action="aim">AIM</button>',
      '<button type="button" data-action="KeyC">CROUCH</button>',
      '<button type="button" data-action="KeyF">LIGHT</button>',
      '<button type="button" data-action="KeyE">RESCUE</button>',
      '<button type="button" data-action="KeyR" id="touch-reload">RELOAD</button>',
      '<button type="button" data-action="fire" id="touch-fire">FIRE</button>',
      '</div>',
      '<button type="button" id="touch-menu" aria-label="Menu">MENU</button>',
      '<div class="touch-hint">Landscape recommended · Left: move · Right: drag to look</div>'
    ].join('');
    this.overlay.type = 'button';
    this.overlay.id = 'touch-start';
    this.overlay.className = 'hidden';
    this.overlay.innerHTML = '<span class="touch-start-title">TAP TO START</span><span>Left joystick: move (double-tap and hold to sprint) · Right side: drag to look</span><span>FIRE to shoot · RELOAD to change magazine</span>';
    document.body.append(this.root, this.overlay);
    this.stick = this.root.querySelector('#touch-joy')!;
    this.knob = this.root.querySelector('#touch-knob')!;

    this.overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.running) return;
      this.onStart();
      this.input.touchActive = true;
      this.input.locked = true;
      this.overlay.classList.add('hidden');
      this.root.classList.remove('hidden');
      this.input.onLockChange(true);
    });

    this.stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.joyId !== null) return;
      this.joyId = e.pointerId;
      const now = performance.now();
      this.joySprint = now - this.lastJoyTap < 350;
      this.lastJoyTap = this.joySprint ? -1000 : now;
      this.stick.classList.toggle('sprinting', this.joySprint);
      this.stick.setPointerCapture(e.pointerId);
      this.moveJoy(e);
    });
    this.stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.joyId) {
        e.preventDefault();
        this.moveJoy(e);
      }
    });
    const endJoy = (e: PointerEvent) => {
      if (e.pointerId === this.joyId) this.resetJoy();
    };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.stick.addEventListener(ev, endJoy);

    const look = this.root.querySelector<HTMLDivElement>('#touch-look')!;
    look.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.lookId !== null) return;
      this.lookId = e.pointerId;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
      look.setPointerCapture(e.pointerId);
    });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId) return;
      e.preventDefault();
      this.input.dx += (e.clientX - this.lookX) * 2.2;
      this.input.dy += (e.clientY - this.lookY) * 2.2;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
    });
    const endLook = (e: PointerEvent) => {
      if (e.pointerId === this.lookId) this.lookId = null;
    };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      look.addEventListener(ev, endLook);

    let aiming = false;
    this.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((b) => {
      const action = b.dataset.action!;
      let pointer: number | null = null;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (pointer !== null) return;
        pointer = e.pointerId;
        b.setPointerCapture(e.pointerId);
        b.classList.add('pressed');
        if (action === 'fire') this.input.setTouchButton(0, true);
        else if (action === 'aim') {
          aiming = !aiming;
          this.input.setTouchButton(2, aiming);
          b.classList.toggle('toggled', aiming);
        } else this.input.setTouchKey(action, true);
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== pointer) return;
        pointer = null;
        b.classList.remove('pressed');
        if (action === 'fire') this.input.setTouchButton(0, false);
        else if (action !== 'aim') this.input.setTouchKey(action, false);
      };
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
        b.addEventListener(ev, end);
    });

    this.root.querySelector('#touch-menu')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onMenu();
    });

    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('touchmove', (e) => {
      if (this.running && this.input.isTouch) e.preventDefault();
    }, { passive: false });

    const release = () => {
      aiming = false;
      this.input.clearTouch();
      this.resetJoy();
      this.lookId = null;
      this.root.querySelectorAll('.pressed,.toggled').forEach((el) => el.classList.remove('pressed', 'toggled'));
    };
    this.release = release;
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) release();
    });
  }

  private release: () => void = () => {};

  private moveJoy(e: PointerEvent): void {
    const r = this.stick.getBoundingClientRect();
    const radius = r.width / 2;
    let x = (e.clientX - (r.left + radius)) / radius;
    let y = (e.clientY - (r.top + radius)) / radius;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.knob.style.transform = 'translate(' + (x * radius * 0.6) + 'px, ' + (y * radius * 0.6) + 'px)';
    this.input.setTouchKey('KeyW', y < -0.3);
    this.input.setTouchKey('KeyS', y > 0.3);
    this.input.setTouchKey('KeyA', x < -0.3);
    this.input.setTouchKey('KeyD', x > 0.3);
    this.input.setTouchKey('ShiftLeft', y < -0.88 || (this.joySprint && y < -0.3));
  }

  private resetJoy(): void {
    this.joyId = null;
    this.joySprint = false;
    this.stick.classList.remove('sprinting');
    this.knob.style.transform = 'translate(0, 0)';
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft']) this.input.setTouchKey(k, false);
  }

  setRunning(running: boolean): void {
    if (!this.input.isTouch || running === this.running) return;
    this.running = running;
    this.release();
    this.input.touchActive = false;
    this.input.locked = false;
    this.root.classList.add('hidden');
    this.overlay.classList.toggle('hidden', !running);
    document.getElementById('pause')?.classList.add('hidden');
  }

  enableDetection(): void {
    if (this.input.isTouch) document.documentElement.classList.add('touch-device');
  }
}
