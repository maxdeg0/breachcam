// Main menu (DOM): callsign, the two big ways to play, and the human-only leaderboard.
import type { PlayerStats } from '../../shared/protocol';
import { headerHtml } from './header';
import { renderBoard } from './lobby';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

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
  private readonly el: Record<string, HTMLElement> = {};
  private timers: number[] = [];
  private callsign = '';

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = `
      ${headerHtml('m')}
      <div class="menu-main">
        <section class="panel menu-op">
          <h2>OPERATOR</h2>
          <label for="m-name">CALLSIGN</label>
          <input id="m-name" maxlength="16" placeholder="VIPER" autocomplete="off" spellcheck="false" />
          <button class="btn" id="m-connect">CONNECT</button>
          <div class="err" id="m-err" role="alert"></div>
          <div class="profile hidden" id="m-profile"></div>
          <div class="menu-actions">
            <button type="button" class="btn primary big menu-btn" id="m-missions"><b>PLAY MISSIONS</b><span>SOLO CAMPAIGN · 3 OPERATIONS · RANKS &amp; XP</span></button>
            <button type="button" class="btn primary big menu-btn" id="m-multi"><b>MULTIPLAYER</b><span>TEAM DEATHMATCH · CO-OP RESCUE · AI BOTS · INVITE FRIENDS</span></button>
          </div>
          <div class="hint">WASD MOVE · SHIFT SPRINT · C CROUCH · LMB FIRE · RMB AIM<br />R RELOAD · F FLASHLIGHT · E SECURE HOSTAGE · TAB SCOREBOARD · ESC RELEASE MOUSE</div>
        </section>
        <section class="panel">
          <h2>LEADERBOARD <span class="sub">HUMANS ONLY · LIVE FROM DB</span></h2>
          <table><thead><tr><th>#</th><th>CALLSIGN</th><th>K</th><th>D</th><th>K/D</th><th>ACC</th><th>W</th><th>RESCUES</th></tr></thead><tbody id="m-board"></tbody></table>
          <h2>RECENT MATCHES <span class="sub">SAVED IN SQLITE</span></h2>
          <div class="matches" id="m-matches"><div class="empty">No matches yet.</div></div>
        </section>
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
    this.el.name!.addEventListener('input', () => this.onName(this.name));
    this.el.name!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') this.el.connect!.click();
    });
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
    this.el.profile!.classList.remove('hidden');
    this.el.profile!.innerHTML = `OPERATOR <b>${esc(username.toUpperCase())}</b><br/>KILLS <b>${st.kills}</b> · DEATHS <b>${st.deaths}</b> · ACC <b>${Math.round(st.accuracy * 100)}%</b><br/>MATCHES <b>${st.matches_played}</b> · WINS <b>${st.wins}</b> · RESCUES <b>${st.hostages_rescued}</b>`;
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    this.timers.forEach((t) => window.clearInterval(t));
    this.timers = [];
    if (v) {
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
