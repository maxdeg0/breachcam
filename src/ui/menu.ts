// Main menu (DOM over the live 3D scene): the big navigation, the operator card (callsign, level, XP,
// career stats), the map that plays as the backdrop, and the records screen (leaderboard + recent matches).
import { isMapId, MAP_LIST, MAPS } from '../../shared/map';
import type { PlayerStats } from '../../shared/protocol';
import { fetchProgress, type ProgressInfo } from './api';
import { ICON } from './icons';
import { renderBoard } from './lobby';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Menu {
  /** Any button was pressed (lets the app unlock audio). */
  onGesture: () => void = () => {};
  /** CONNECT was pressed with this callsign. */
  onConnect: (callsign: string) => void = () => {};
  /** PLAY MISSIONS. */
  onMissions: () => void = () => {};
  /** MULTIPLAYER. */
  onMultiplayer: () => void = () => {};
  /** The callsign field changed (kept in sync with the multiplayer screen). */
  onName: (callsign: string) => void = () => {};
  /** A different backdrop map was picked. */
  onMap: (id: string) => void = () => {};
  /** SETTINGS / CREDITS in the navigation. */
  onSettings: () => void = () => {};
  onCredits: () => void = () => {};
  private readonly el: Record<string, HTMLElement> = {};
  private timers: number[] = [];
  private callsign = '';
  private map = 'safehouse';
  private stats: PlayerStats | null = null;
  private progress: ProgressInfo | null = null;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      <div class="menu-home" id="m-home">
        <header class="top">
          <div class="brand-lock">
            <div class="brand">BREACH<b>CAM</b></div>
            <div class="tag">AXON-SIM // TACTICAL BODYCAM</div>
          </div>
          <div class="top-right">
            <div class="conn" id="m-conn">OFFLINE</div>
            <div class="online" id="m-online">0 PLAYERS ONLINE</div>
            <button type="button" class="chip" id="m-mute" aria-pressed="false"></button>
            <button type="button" class="chip" id="m-settings" aria-label="Settings">${ICON.sliders}<span>SETTINGS</span></button>
            <button type="button" class="chip" id="m-credits" aria-label="Credits">${ICON.info}<span>CREDITS</span></button>
          </div>
        </header>
        <nav class="nav" aria-label="Main">
          <button type="button" class="nav-item" id="m-multi"><span class="nav-idx">01</span><span class="nav-text"><b>MULTIPLAYER</b><i>TEAM DEATHMATCH · CO-OP RESCUE · <em id="m-multi-online">0 PLAYERS ONLINE</em></i></span><span class="nav-go">${ICON.next}</span></button>
          <button type="button" class="nav-item" id="m-missions"><span class="nav-idx">02</span><span class="nav-text"><b>PLAY MISSIONS</b><i>SOLO CAMPAIGN · 3 OPERATIONS · RANKS &amp; XP</i></span><span class="nav-go">${ICON.next}</span></button>
          <button type="button" class="nav-item" id="m-records"><span class="nav-idx">03</span><span class="nav-text"><b>LEADERBOARD</b><i>HUMANS ONLY · RECENT MATCHES</i></span><span class="nav-go">${ICON.next}</span></button>
          <button type="button" class="nav-item" id="m-nav-settings"><span class="nav-idx">04</span><span class="nav-text"><b>SETTINGS</b><i>CONTROLS · AUDIO · GRAPHICS</i></span><span class="nav-go">${ICON.next}</span></button>
          <button type="button" class="nav-item" id="m-nav-credits"><span class="nav-idx">05</span><span class="nav-text"><b>CREDITS</b><i>ASSETS · AUDIO · FONTS</i></span><span class="nav-go">${ICON.next}</span></button>
        </nav>
        <aside class="opcard" id="m-profile" aria-label="Operator">
          <div class="op-head">
            <div class="emblem" aria-hidden="true">${ICON.shield}</div>
            <div class="op-id">
              <label class="lbl" for="m-name">OPERATOR // CALLSIGN</label>
              <div class="op-name">
                <input id="m-name" maxlength="16" placeholder="VIPER" autocomplete="off" spellcheck="false" aria-describedby="m-err" />
                <button type="button" class="btn ghost mini" id="m-connect">CONNECT</button>
              </div>
              <div class="err" id="m-err" role="alert"></div>
            </div>
            <div class="op-level"><span class="lbl">LEVEL</span><b id="m-level">1</b></div>
          </div>
          <div class="xp">
            <div class="xp-bar" role="progressbar" aria-label="Progress to next level" aria-valuemin="0" aria-valuemax="100" id="m-xpbar"><i id="m-xpfill"></i></div>
            <div class="xp-meta"><span id="m-xp">NO RECORD YET</span><span id="m-xpnext"></span></div>
          </div>
          <dl class="stats" id="m-stats">
            <div><dt>KILLS</dt><dd id="m-s-kills">—</dd></div>
            <div><dt>DEATHS</dt><dd id="m-s-deaths">—</dd></div>
            <div><dt>ACCURACY</dt><dd id="m-s-acc">—</dd></div>
            <div><dt>MATCHES</dt><dd id="m-s-matches">—</dd></div>
            <div><dt>WINS</dt><dd id="m-s-wins">—</dd></div>
            <div><dt>RESCUES</dt><dd id="m-s-rescues">—</dd></div>
          </dl>
          <div class="op-foot">${ICON.db}<span>CAREER RECORD · SQLITE</span></div>
        </aside>
        <footer class="menu-foot">
          <div class="backdrop">
            <span class="lbl">BACKDROP</span>
            <div class="mmaps" id="m-maps" role="group" aria-label="Backdrop map">
              ${MAP_LIST.map((m) => `<button type="button" class="mmap" data-map="${esc(m.id)}">${esc(m.title.toUpperCase())}</button>`).join('')}
            </div>
          </div>
          <div class="build">${ICON.server}<span>NODE.JS SESSION SERVER</span></div>
        </footer>
      </div>
      <div class="records hidden" id="m-recordsview">
        <header class="top">
          <button type="button" class="chip back" id="m-records-back" data-sound="back">${ICON.back}<span>MENU</span></button>
          <div class="screen-title"><span class="lbl">RECORDS // HUMANS ONLY</span><h1>LEADERBOARD</h1></div>
          <div class="top-right"><div class="lbl">${ICON.db}<span>SQLITE · LIVE</span></div></div>
        </header>
        <div class="rec-main">
          <section class="rec-board">
            <h2 class="lbl">TOP OPERATORS <span>MINIMUM 1 MATCH</span></h2>
            <table><thead><tr><th>#</th><th>CALLSIGN</th><th>K</th><th>D</th><th>K/D</th><th>ACC</th><th>W</th><th>RESCUES</th></tr></thead><tbody id="m-board"></tbody></table>
          </section>
          <section class="rec-matches">
            <h2 class="lbl">RECENT MATCHES <span>SAVED IN SQLITE</span></h2>
            <div class="matches" id="m-matches"><div class="empty">No matches yet.</div></div>
          </section>
        </div>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="m-"]')) this.el[n.id.slice(2)] = n;
    const click = (id: string, fn: () => void): void =>
      this.el[id]!.addEventListener('click', () => {
        this.onGesture();
        fn();
      });
    click('connect', () => this.onConnect(this.name));
    click('missions', () => this.onMissions());
    click('multi', () => this.onMultiplayer());
    click('records', () => this.view('records'));
    click('records-back', () => this.view('home'));
    click('nav-settings', () => this.onSettings());
    click('nav-credits', () => this.onCredits());
    this.el.name!.addEventListener('input', () => this.onName(this.name));
    this.el.name!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') this.el.connect!.click();
    });
    this.el.maps!.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.mmap')?.dataset.map;
      if (!id || !isMapId(id) || id === this.map) return;
      this.onGesture();
      this.setMap(id);
      this.onMap(id);
    });
    this.paintMaps();
  }

  /** The callsign in the input. */
  get name(): string {
    return (this.el.name as HTMLInputElement).value.trim();
  }

  setCallsign(name: string): void {
    this.callsign = name;
    (this.el.name as HTMLInputElement).value = name;
  }

  setStatus(s: 'connecting' | 'online' | 'offline'): void {
    const conn = this.el.conn!;
    conn.textContent = s === 'online' ? `ONLINE · ${this.callsign.toUpperCase()}` : s.toUpperCase();
    conn.className = `conn ${s}`;
    const btn = this.el.connect as HTMLButtonElement;
    btn.disabled = s === 'connecting';
    btn.textContent = s === 'connecting' ? 'CONNECTING…' : s === 'online' ? (this.name === this.callsign ? 'CONNECTED' : 'UPDATE CALLSIGN') : 'CONNECT';
  }

  setError(msg: string): void {
    this.el.err!.textContent = msg;
  }

  setProfile(username: string, st: PlayerStats): void {
    this.stats = st;
    this.el['s-kills']!.textContent = String(st.kills);
    this.el['s-deaths']!.textContent = String(st.deaths);
    this.el['s-acc']!.textContent = `${Math.round(st.accuracy * 100)}%`;
    this.el['s-matches']!.textContent = String(st.matches_played);
    this.el['s-wins']!.textContent = String(st.wins);
    this.el['s-rescues']!.textContent = String(st.hostages_rescued);
    void this.refreshProgress(username);
  }

  /** Level + XP come from the campaign progression table. */
  private async refreshProgress(username: string): Promise<void> {
    const p = (await fetchProgress(username))?.player ?? null;
    if (p) this.progress = { player: p, missions: [], recent: [] };
    this.paintLevel();
  }

  private paintLevel(): void {
    const p = this.progress?.player;
    if (!p) {
      this.el.level!.textContent = '1';
      this.el.xp!.textContent = this.stats ? 'NO CAMPAIGN RECORD YET' : 'CONNECT TO LOAD YOUR RECORD';
      this.el.xpnext!.textContent = '';
      this.el.xpfill!.style.width = '0%';
      return;
    }
    const span = Math.max(1, p.xp_for_next_level - p.xp_for_level);
    const pct = Math.max(0, Math.min(100, ((p.xp - p.xp_for_level) / span) * 100));
    this.el.level!.textContent = String(p.level);
    this.el.xpfill!.style.width = `${pct.toFixed(1)}%`;
    this.el.xpbar!.setAttribute('aria-valuenow', String(Math.round(pct)));
    this.el.xp!.textContent = `${p.xp} XP`;
    this.el.xpnext!.textContent = `NEXT LEVEL ${p.xp_for_next_level} XP`;
  }

  /** Live players-online count (from the session server). */
  setOnline(n: number): void {
    const text = `${n} PLAYER${n === 1 ? '' : 'S'} ONLINE`;
    this.el.online!.textContent = text;
    this.el['multi-online']!.textContent = text;
    this.el.online!.classList.toggle('live', n > 0);
  }

  /** Backdrop map: highlight the button. */
  setMap(id: string): void {
    if (!isMapId(id)) return;
    this.map = id;
    this.paintMaps();
  }

  private paintMaps(): void {
    for (const b of this.el.maps!.querySelectorAll<HTMLElement>('.mmap')) {
      const on = b.dataset.map === this.map;
      b.classList.toggle('sel', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  /** Switch between the home screen and the records screen. */
  private view(v: 'home' | 'records'): void {
    this.el.home!.classList.toggle('hidden', v !== 'home');
    this.el.recordsview!.classList.toggle('hidden', v !== 'records');
    this.root.dataset.view = v;
    if (v === 'records') void this.refreshBoard();
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    this.timers.forEach((t) => window.clearInterval(t));
    this.timers = [];
    if (v) {
      this.view('home');
      void this.refreshBoard();
      this.timers.push(window.setInterval(() => void this.refreshBoard(), 10000));
    }
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  async refreshBoard(): Promise<void> {
    if (this.root.classList.contains('hidden')) return;
    await renderBoard(this.el.board!, this.el.matches!, this.callsign);
  }
}

/** Title of a map id (for headings). */
export const mapTitle = (id: string): string => (MAPS[id]?.title ?? id).toUpperCase();
