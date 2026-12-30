// Minimal bodycam HUD overlay (DOM): REC + live clock, ammo, health, objective, prompts, kill feed,
// plus the campaign tracker (objectives, countdown, hostiles left, medkits) shown during a mission.
import type { MissionState } from '../../shared/protocol';
const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

export class Hud {
  private readonly el: Record<string, HTMLElement> = {};
  private lastClock = '';
  private feedCount = 0;
  private dmgTimer = 0;
  private missionKey = '';
  private targetText = '';

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="hud-tl"><div class="obj" id="h-obj"><span class="obj-mark">▸</span><span id="h-objtext">LOCATE &amp; SECURE HOSTAGE</span></div>
        <div class="obj-sub" id="h-room">ROOM -----</div>
        <div class="mission hidden" id="h-mission"><div class="m-op" id="h-mop"></div><ol class="m-objs" id="h-mobjs"></ol><div class="m-dist" id="h-mdist"></div></div></div>
      <div class="hud-tc hidden" id="h-mbar"><div class="m-time" id="h-mtime"></div><div class="m-row"><span id="h-mhost"></span><span id="h-mkit"></span></div></div>
      <div class="tdmbar hidden" id="h-tdm"></div>
      <button type="button" class="sbbtn hidden" id="h-sbbtn" aria-label="Toggle scoreboard">SCORES</button>
      <div class="sb hidden" id="h-sb" role="region" aria-label="Scoreboard"></div>
      <div class="heal" id="h-heal"></div>
      <div class="hud-tr"><div class="rec"><span class="dot"></span>REC</div><div id="h-clock"></div><div class="cam">AXON-SIM // CAM 04</div>
        <div id="h-feed"></div></div>
      <div class="hud-bl"><div class="hp" id="h-hpbox"><div class="hp-bar"><i id="h-hpfill"></i></div><span id="h-hp">100</span></div>
        <div class="stance" id="h-stance">STAND · LIGHT ON</div></div>
      <div class="hud-br"><div class="ammo" id="h-ammobox"><span id="h-ammo">30</span><span class="sep">/</span><span class="res" id="h-reserve">90</span></div>
        <div class="reload hidden" id="h-reload">RELOADING</div></div>
      <div class="hud-c"><div class="cross" id="h-cross"></div><div class="hitmark" id="h-hit"></div><div class="dmg" id="h-dmg"><svg viewBox="0 0 44 16" width="44" height="16"><path d="M3 13 L22 3 L41 13" /></svg></div>
        <div class="prompt hidden" id="h-prompt"><span id="h-prompttext"></span><i id="h-promptbar"></i></div></div>
      <div class="hud-bc" id="h-status"></div>
      <div class="down hidden" id="h-down">OPERATOR DOWN<span id="h-downsub">RESPAWN IN <b id="h-downt">5</b></span></div>
      <div class="count hidden" id="h-count"></div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="h-"]')) this.el[n.id.slice(2)] = n;
    this.el.sbbtn!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onScoreboardButton();
    });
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
    h.className = 'heal';
    void h.offsetWidth; // restart the animation
    h.className = 'heal on';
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
