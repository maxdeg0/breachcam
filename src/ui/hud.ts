// Bodycam HUD overlay (DOM): compass with objective markers, objective tracker, mission timer, ammo, health,
// SVG crosshair with hit / kill markers, kill feed, damage vignette + direction indicator, prompts,
// respawn countdown, live scoreboard. Every element keeps its `h-*` id so the game code stays unchanged.
import type { MissionState } from '../../shared/protocol';
import { ICON } from './icons';

const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

/** Pixels per degree on the compass strip. */
const PX = 3.2;
const CARDINAL: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };

export interface CompassMarker {
  /** Bearing in degrees, clockwise from north (north = -Z). */
  bearing: number;
  /** Distance in metres. */
  dist: number;
  kind: 'hostage' | 'extract';
}

export class Hud {
  private readonly el: Record<string, HTMLElement> = {};
  private lastClock = '';
  private dmgTimer = 0;
  private missionKey = '';
  private targetText = '';
  private lastAmmo = -1;
  private lastHeading = -999;
  private lastMarks = '';
  private compassW = 0;
  private vignette = -1;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="hud-vig" id="h-vig"></div>
      <div class="hud-heal" id="h-heal"></div>
      <div class="hud-top">
        <div class="compass" id="h-compass" aria-hidden="true">
          <div class="cmp-win"><div class="cmp-strip" id="h-cmpstrip"></div><div class="cmp-marks" id="h-cmpmarks"></div></div>
          <div class="cmp-caret"></div>
          <div class="cmp-head"><span id="h-heading">000</span><i>°</i></div>
        </div>
        <div class="hud-tc hidden" id="h-mbar"><span class="lbl">TIME</span><div class="m-time" id="h-mtime"></div><div class="m-row"><span id="h-mhost"></span><span id="h-mkit"></span></div></div>
        <div class="tdmbar hidden" id="h-tdm"></div>
      </div>
      <div class="hud-tl">
        <div class="obj" id="h-obj"><span class="obj-mark"></span><span id="h-objtext">LOCATE &amp; SECURE HOSTAGE</span></div>
        <div class="obj-sub" id="h-room">ROOM -----</div>
        <div class="mission hidden" id="h-mission"><div class="m-op" id="h-mop"></div><ol class="m-objs" id="h-mobjs"></ol><div class="m-dist" id="h-mdist"></div></div>
      </div>
      <div class="hud-tr">
        <div class="rec"><span class="dot"></span><b>REC</b><span id="h-clock"></span></div>
        <div class="feed" id="h-feed" aria-live="off"></div>
      </div>
      <button type="button" class="sbbtn hidden" id="h-sbbtn" aria-label="Toggle scoreboard">${ICON.trophy}<span>SCORES</span></button>
      <div class="sb hidden" id="h-sb" role="region" aria-label="Scoreboard"></div>
      <div class="hud-bl">
        <div class="vital" id="h-hpbox"><span class="lbl">VITALS</span><div class="hp"><span id="h-hp">100</span></div><div class="hp-bar"><i id="h-hpfill"></i></div></div>
        <div class="stance" id="h-stance">STAND · LIGHT ON</div>
      </div>
      <div class="hud-br">
        <div class="ammo" id="h-ammobox"><span class="lbl">SCAR-H · 5.56</span><div class="ammo-n"><span id="h-ammo">30</span><span class="sep">/</span><span class="res" id="h-reserve">90</span></div><div class="pips" id="h-pips"></div></div>
        <div class="reload hidden" id="h-reload">RELOADING</div>
      </div>
      <div class="hud-c">
        <svg class="cross" id="h-cross" viewBox="-20 -20 40 40" aria-hidden="true"><path d="M0-12v6M0 12v-6M-12 0h6M12 0h-6"/><circle r="0.9"/></svg>
        <svg class="hitmark" id="h-hit" viewBox="-20 -20 40 40" aria-hidden="true">
          <g class="hm-hit"><path d="M-13-13l5.5 5.5M13-13l-5.5 5.5M-13 13l5.5-5.5M13 13l-5.5-5.5"/></g>
          <g class="hm-kill"><path d="M-16-16l8 8M16-16l-8 8M-16 16l8-8M16 16l-8-8"/><path class="hm-ring" d="M-9.5-16.5h-7v7M9.5-16.5h7v7M-9.5 16.5h-7v-7M9.5 16.5h7v-7"/></g>
        </svg>
        <svg class="dmg" id="h-dmg" viewBox="-130 -130 260 260" aria-hidden="true"><path d="M-46-108A118 118 0 0 1 46-108"/><path class="dmg-core" d="M-22-115A117 117 0 0 1 22-115"/></svg>
        <div class="prompt hidden" id="h-prompt"><span id="h-prompttext"></span><i id="h-promptbar"></i></div>
      </div>
      <div class="hud-bc" id="h-status"></div>
      <div class="down hidden" id="h-down"><span class="lbl">OPERATOR DOWN</span><b id="h-downtitle">KILLED IN ACTION</b><span id="h-downsub">RESPAWN IN <b id="h-downt">5</b></span></div>
      <div class="count hidden" id="h-count"></div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="h-"]')) this.el[n.id.slice(2)] = n;
    this.el.sbbtn!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onScoreboardButton();
    });
    // compass strip: three turns of ticks so the window never runs out of strip
    const ticks: string[] = [];
    for (let d = -180; d <= 540; d += 15) {
      const n = ((d % 360) + 360) % 360;
      const name = CARDINAL[n];
      const cls = n % 90 === 0 ? 'card' : name ? 'inter' : n % 30 === 0 ? 'num' : 'tick';
      ticks.push(`<i class="${cls}" style="left:${((d + 180) * PX).toFixed(1)}px">${name ?? (n % 30 === 0 ? n : '')}</i>`);
    }
    this.el.cmpstrip!.innerHTML = ticks.join('');
    this.el.pips!.innerHTML = '<i></i>'.repeat(30);
    window.addEventListener('resize', () => (this.compassW = 0));
    this.tick();
  }

  /** The scoreboard button was tapped (mobile: toggles the scoreboard). */
  onScoreboardButton: () => void = () => {};

  /** Team deathmatch header: team scores and the match clock (null hides it). */
  setMatchBar(html: string | null): void {
    this.el.tdm!.classList.toggle('hidden', html === null);
    if (html !== null && this.el.tdm!.innerHTML !== html) this.el.tdm!.innerHTML = html;
  }

  showScoreboard(v: boolean): void {
    this.el.sb!.classList.toggle('hidden', !v);
  }

  setScoreboard(html: string): void {
    if (this.el.sb!.innerHTML !== html) this.el.sb!.innerHTML = html;
  }

  /** The SCORES button only makes sense where there is no Tab key. */
  showScoreboardButton(v: boolean): void {
    this.el.sbbtn!.classList.toggle('hidden', !v);
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  /** Live camera clock, once per second. */
  tick(): void {
    const s = `${new Date().toISOString().slice(11, 19)}Z`;
    if (s !== this.lastClock) {
      this.lastClock = s;
      this.el.clock!.textContent = s;
    }
  }

  /** Compass heading (degrees, clockwise from north) and the objective markers riding on the strip. */
  setCompass(heading: number, markers: CompassMarker[]): void {
    const h = ((heading % 360) + 360) % 360;
    if (!this.compassW) this.compassW = this.el.compass!.clientWidth || 360;
    const key = markers.map((m) => `${m.kind}${Math.round(m.bearing)}:${Math.round(m.dist)}`).join('|');
    if (Math.abs(h - this.lastHeading) < 0.15 && key === this.lastMarks) return;
    this.lastHeading = h;
    const w = this.compassW;
    this.el.cmpstrip!.style.transform = `translate3d(${(w / 2 - (h + 180) * PX).toFixed(1)}px,0,0)`;
    const hd = Math.round(h) % 360;
    this.el.heading!.textContent = String(hd).padStart(3, '0');
    if (key !== this.lastMarks) {
      this.lastMarks = key;
      const half = w / 2 - 18;
      this.el.cmpmarks!.innerHTML = markers
        .map((m) => {
          let diff = (((m.bearing - h) % 360) + 540) % 360 - 180;
          const edge = Math.abs(diff) > half / PX;
          if (edge) diff = Math.sign(diff) * (half / PX);
          return `<span class="cmp-mark ${m.kind}${edge ? ' edge' : ''}" style="left:${(w / 2 + diff * PX).toFixed(1)}px"><i></i><em>${Math.round(m.dist)}M</em></span>`;
        })
        .join('');
    } else {
      // same markers, new heading: slide them along with the strip
      const half = w / 2 - 18;
      [...this.el.cmpmarks!.children].forEach((node, i) => {
        const m = markers[i];
        if (!m) return;
        let diff = (((m.bearing - h) % 360) + 540) % 360 - 180;
        const edge = Math.abs(diff) > half / PX;
        if (edge) diff = Math.sign(diff) * (half / PX);
        (node as HTMLElement).style.left = `${(w / 2 + diff * PX).toFixed(1)}px`;
        node.classList.toggle('edge', edge);
      });
    }
  }

  setAmmo(ammo: number, reserve: number, reloading: boolean): void {
    this.el.ammo!.textContent = String(ammo);
    this.el.reserve!.textContent = String(reserve);
    this.el.ammobox!.classList.toggle('low', ammo <= 10 && ammo > 0);
    this.el.ammobox!.classList.toggle('empty', ammo === 0);
    this.el.reload!.classList.toggle('hidden', !reloading);
    if (ammo !== this.lastAmmo) {
      this.lastAmmo = ammo;
      const pips = this.el.pips!.children;
      for (let i = 0; i < pips.length; i++) pips[i]!.classList.toggle('spent', i >= ammo);
    }
  }

  setHealth(hp: number): void {
    const v = Math.max(0, Math.round(hp));
    this.el.hp!.textContent = String(v);
    this.el.hpfill!.style.width = `${Math.max(0, Math.min(100, hp))}%`;
    this.el.hpbox!.classList.toggle('low', hp <= 35);
  }

  setStance(text: string): void {
    if (this.el.stance!.textContent !== text) this.el.stance!.textContent = text;
  }

  setObjective(text: string, cls: '' | 'done' | 'fail' = ''): void {
    if (this.el.objtext!.textContent !== text) this.el.objtext!.textContent = text;
    this.el.obj!.className = `obj ${cls}`;
  }

  setRoom(code: string, ops: number): void {
    this.el.room!.textContent = `ROOM ${code} · ${ops} OP${ops === 1 ? '' : 'S'}`;
  }

  setStatus(text: string): void {
    if (this.el.status!.textContent !== text) this.el.status!.textContent = text;
  }

  setAds(ads: boolean): void {
    this.el.cross!.classList.toggle('off', ads);
  }

  /** Red edge vignette: 0 = none, 1 = just hit. */
  setVignette(v: number): void {
    const q = Math.round(Math.max(0, Math.min(1, v)) * 20) / 20;
    if (q === this.vignette) return;
    this.vignette = q;
    this.el.vig!.style.opacity = String(q);
  }

  prompt(text: string | null, progress = 0): void {
    this.el.prompt!.classList.toggle('hidden', text === null);
    if (text !== null) {
      this.el.prompttext!.innerHTML = text;
      this.el.promptbar!.style.width = `${Math.round(progress * 100)}%`;
    }
  }

  hitmarker(kill: boolean): void {
    // the marker is an <svg> element: className is read-only there, so set the attribute and force a reflow
    const h = this.el.hit!;
    h.setAttribute('class', 'hitmark');
    void h.getBoundingClientRect().width; // restart the animation
    h.setAttribute('class', `hitmark on${kill ? ' kill' : ''}`);
  }

  /** `angle` is the direction of the attacker relative to where the player looks (rad, + = left). */
  damageFrom(angle: number): void {
    this.el.dmg!.style.transform = `rotate(${(-angle * 180) / Math.PI}deg)`;
    this.el.dmg!.classList.add('on');
    this.dmgTimer = 1.1;
  }

  feed(html: string): void {
    const d = document.createElement('div');
    d.className = 'fd';
    d.innerHTML = html;
    this.el.feed!.prepend(d);
    while (this.el.feed!.children.length > 5) this.el.feed!.lastElementChild!.remove();
    window.setTimeout(() => d.remove(), 6000);
  }

  /** `respawn` is false in a mission: going down ends the operation, there is nothing to wait for. */
  down(seconds: number | null, respawn = true): void {
    this.el.down!.classList.toggle('hidden', seconds === null);
    this.el.downsub!.classList.toggle('hidden', !respawn);
    if (seconds !== null) this.el.downt!.textContent = String(Math.max(0, Math.ceil(seconds)));
  }

  /**
   * Campaign tracker. `null` hides it (ordinary matches). The server sends the state four times a
   * second; the DOM is only touched when something it shows has changed.
   */
  setMission(st: MissionState | null, opName = ''): void {
    this.el.mission!.classList.toggle('hidden', st === null);
    this.el.mbar!.classList.toggle('hidden', st === null);
    if (!st) {
      this.missionKey = '';
      return;
    }
    const secs = Math.ceil(st.timeLeftMs / 1000);
    const key = `${st.stage}|${st.status}|${secs}|${st.hostilesLeft}|${st.pickupsLeft}`;
    if (key === this.missionKey) return;
    this.missionKey = key;
    this.el.mop!.textContent = opName;
    const list = this.el.mobjs!;
    list.textContent = '';
    st.objectives.forEach((o, i) => {
      const li = document.createElement('li');
      li.className = o.done ? 'done' : i === st.stage && st.status === 'active' ? 'active' : '';
      li.textContent = o.label;
      list.append(li);
    });
    this.el.mtime!.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    this.el.mtime!.classList.toggle('low', secs <= 60);
    this.el.mhost!.textContent = `HOSTILES ${st.hostilesLeft}/${st.hostilesTotal}`;
    this.el.mkit!.textContent = `MEDKITS ${st.pickupsLeft}`;
    if (st.status === 'active') this.setObjective(st.objectives[Math.min(st.stage, st.objectives.length - 1)]!.label);
    else this.setObjective(st.status === 'success' ? 'MISSION COMPLETE' : 'MISSION FAILED', st.status === 'success' ? 'done' : 'fail');
  }

  /** Distance / bearing hint to whatever the current objective points at (empty = none). */
  setTarget(text: string): void {
    if (text === this.targetText) return;
    this.targetText = text;
    this.el.mdist!.textContent = text;
  }

  /** Medkit feedback: a blue pulse over the whole frame. */
  heal(): void {
    const h = this.el.heal!;
    h.className = 'hud-heal';
    void h.offsetWidth; // restart the animation
    h.className = 'hud-heal on';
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
