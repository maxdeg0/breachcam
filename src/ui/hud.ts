// Minimal bodycam HUD overlay (DOM): REC + live clock, ammo, health, objective, prompts, kill feed.
const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

export class Hud {
  private readonly el: Record<string, HTMLElement> = {};
  private lastClock = '';
  private feedCount = 0;
  private dmgTimer = 0;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="hud-tl"><div class="obj" id="h-obj"><span class="obj-mark">▸</span><span id="h-objtext">LOCATE &amp; SECURE HOSTAGE</span></div>
        <div class="obj-sub" id="h-room">ROOM -----</div></div>
      <div class="hud-tr"><div class="rec"><span class="dot"></span>REC</div><div id="h-clock"></div><div class="cam">AXON-SIM // CAM 04</div>
        <div id="h-feed"></div></div>
      <div class="hud-bl"><div class="hp" id="h-hpbox"><div class="hp-bar"><i id="h-hpfill"></i></div><span id="h-hp">100</span></div>
        <div class="stance" id="h-stance">STAND · LIGHT ON</div></div>
      <div class="hud-br"><div class="ammo" id="h-ammobox"><span id="h-ammo">30</span><span class="sep">/</span><span class="res" id="h-reserve">90</span></div>
        <div class="reload hidden" id="h-reload">RELOADING</div></div>
      <div class="hud-c"><div class="cross" id="h-cross"></div><div class="hitmark" id="h-hit"></div><div class="dmg" id="h-dmg"><svg viewBox="0 0 44 16" width="44" height="16"><path d="M3 13 L22 3 L41 13" /></svg></div>
        <div class="prompt hidden" id="h-prompt"><span id="h-prompttext"></span><i id="h-promptbar"></i></div></div>
      <div class="hud-bc" id="h-status"></div>
      <div class="down hidden" id="h-down">OPERATOR DOWN<span>RESPAWN IN <b id="h-downt">5</b></span></div>
      <div class="count hidden" id="h-count"></div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="h-"]')) this.el[n.id.slice(2)] = n;
    this.tick();
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  /** Live camera clock, once per second. */
  tick(): void {
    const s = `${new Date().toISOString().slice(0, 19)}Z`;
    if (s !== this.lastClock) {
      this.lastClock = s;
      this.el.clock!.textContent = s;
    }
  }

  setAmmo(ammo: number, reserve: number, reloading: boolean): void {
    this.el.ammo!.textContent = String(ammo);
    this.el.reserve!.textContent = String(reserve);
    this.el.ammobox!.classList.toggle('low', ammo <= 10 && ammo > 0);
    this.el.ammobox!.classList.toggle('empty', ammo === 0);
    this.el.reload!.classList.toggle('hidden', !reloading);
  }

  setHealth(hp: number): void {
    this.el.hp!.textContent = String(Math.max(0, Math.round(hp)));
    this.el.hpfill!.style.width = `${Math.max(0, Math.min(100, hp))}%`;
    this.el.hpbox!.classList.toggle('low', hp <= 35);
  }

  setStance(text: string): void {
    this.el.stance!.textContent = text;
  }

  setObjective(text: string, cls: '' | 'done' | 'fail' = ''): void {
    this.el.objtext!.textContent = text;
    this.el.obj!.className = `obj ${cls}`;
  }

  setRoom(code: string, ops: number): void {
    this.el.room!.textContent = `ROOM ${code} · ${ops} OP${ops === 1 ? '' : 'S'}`;
  }

  setStatus(text: string): void {
    this.el.status!.textContent = text;
  }

  setAds(ads: boolean): void {
    this.el.cross!.classList.toggle('off', ads);
  }

  prompt(text: string | null, progress = 0): void {
    this.el.prompt!.classList.toggle('hidden', text === null);
    if (text !== null) {
      this.el.prompttext!.innerHTML = text;
      this.el.promptbar!.style.width = `${Math.round(progress * 100)}%`;
    }
  }

  hitmarker(kill: boolean): void {
    const h = this.el.hit!;
    h.className = 'hitmark';
    void h.offsetWidth; // restart the animation
    h.className = `hitmark on${kill ? ' kill' : ''}`;
  }

  /** `angle` is the direction of the attacker relative to where the player looks (rad, + = left). */
  damageFrom(angle: number): void {
    this.el.dmg!.style.transform = `rotate(${(-angle * 180) / Math.PI}deg)`;
    this.el.dmg!.classList.add('on');
    this.dmgTimer = 0.04;
  }

  feed(html: string): void {
    const d = document.createElement('div');
    d.innerHTML = html;
    this.el.feed!.prepend(d);
    if (++this.feedCount > 5) {
      this.el.feed!.lastElementChild?.remove();
      this.feedCount = 5;
    }
    window.setTimeout(() => {
      d.remove();
      this.feedCount = Math.max(0, this.feedCount - 1);
    }, 6000);
  }

  down(seconds: number | null): void {
    this.el.down!.classList.toggle('hidden', seconds === null);
    if (seconds !== null) this.el.downt!.textContent = String(Math.max(0, Math.ceil(seconds)));
  }

  countdown(n: number | null): void {
    this.el.count!.classList.toggle('hidden', n === null);
    if (n !== null) this.el.count!.textContent = n > 0 ? String(n) : 'GO';
  }

  update(dt: number): void {
    this.tick();
    if (this.dmgTimer > 0) {
      this.dmgTimer -= dt;
      if (this.dmgTimer <= 0) this.el.dmg!.classList.remove('on');
    }
  }
}
