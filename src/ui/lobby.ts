// Dark tactical lobby overlay: callsign, create/join/quick deploy, live roster, leaderboard.
import type { LobbyInfo, PlayerStats, ServerMsg } from '../../shared/protocol';
import type { NetClient } from '../net/net';
import { fetchLeaderboard, fetchMatches } from './api';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Lobby {
  /** Called on any button click (lets the app unlock audio). */
  onGesture: () => void = () => {};
  onConnect: (callsign: string) => void = () => {};
  room: Extract<ServerMsg, { t: 'lobby_state' }> | null = null;
  private readonly el: Record<string, HTMLElement> = {};
  private online = false;
  private pendingQuick = false;
  private timers: number[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly net: NetClient,
  ) {
    root.innerHTML = `
      <div class="lobby-head"><div class="brand">BREACH<b>CAM</b></div><div class="tag">AXON-SIM // TACTICAL BODYCAM</div><div class="conn" id="l-conn">OFFLINE</div></div>
      <div class="lobby-main">
        <section class="panel">
          <h2>OPERATOR</h2>
          <label for="l-name">CALLSIGN</label>
          <input id="l-name" maxlength="16" placeholder="VIPER" autocomplete="off" spellcheck="false" />
          <button class="btn primary" id="l-connect">CONNECT</button>
          <div class="profile hidden" id="l-profile"></div>
          <h2>DEPLOY</h2>
          <button class="btn" id="l-create">CREATE ROOM</button>
          <div class="row" style="margin-top:8px"><input id="l-code" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false" /><button class="btn" id="l-join" style="margin-top:0;width:110px">JOIN</button></div>
          <button class="btn" id="l-quick">QUICK DEPLOY</button>
          <div class="err" id="l-err"></div>
          <h2>OPEN ROOMS <span class="sub">CLICK TO JOIN</span></h2>
          <div class="rooms" id="l-rooms"><div class="empty">No open rooms.</div></div>
        </section>
        <section class="panel">
          <h2>ROOM <em id="l-roomcode">-----</em></h2>
          <div class="roster" id="l-roster"><div class="empty">Not in a room. Create one, join by code, or quick deploy.</div></div>
          <button class="btn primary big" id="l-deploy" disabled>DEPLOY</button>
          <button class="btn ghost" id="l-leave" disabled>LEAVE ROOM</button>
          <div class="hint">WASD MOVE · SHIFT SPRINT · C CROUCH · LMB FIRE · RMB AIM<br />R RELOAD · F FLASHLIGHT · E SECURE HOSTAGE · ESC RELEASE MOUSE</div>
        </section>
        <section class="panel">
          <h2>LEADERBOARD <span class="sub">LIVE FROM DB</span></h2>
          <table><thead><tr><th>#</th><th>CALLSIGN</th><th>K</th><th>D</th><th>K/D</th><th>ACC</th><th>W</th><th>RESCUES</th></tr></thead><tbody id="l-board"></tbody></table>
          <h2>RECENT MATCHES</h2>
          <div class="matches" id="l-matches"><div class="empty">No matches yet.</div></div>
        </section>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="l-"]')) this.el[n.id.slice(2)] = n;
    const click = (id: string, fn: () => void): void =>
      this.el[id]!.addEventListener('click', () => {
        this.onGesture();
        fn();
      });
    click('connect', () => {
      const name = (this.el.name as HTMLInputElement).value.trim();
      if (!/^[A-Za-z0-9_-]{2,16}$/.test(name)) {
        this.setError('Callsign: 2-16 characters (letters, digits, _ or -).');
        return;
      }
      this.setError('');
      this.onConnect(name);
    });
    this.el.name!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') this.el.connect!.click();
    });
    click('create', () => this.net.send({ t: 'lobby_create' }));
    click('join', () => {
      const code = (this.el.code as HTMLInputElement).value.trim().toUpperCase();
      if (code.length !== 5) {
        this.setError('Room codes are 5 characters.');
        return;
      }
      this.net.send({ t: 'lobby_join', code });
    });
    click('quick', () => {
      this.pendingQuick = true;
      this.net.send({ t: 'lobby_quickjoin' });
    });
    click('deploy', () => this.net.send({ t: 'lobby_start' }));
    click('leave', () => this.net.send({ t: 'lobby_leave' }));
    this.el.rooms!.addEventListener('click', (e) => {
      const code = (e.target as HTMLElement).closest<HTMLElement>('.room')?.dataset.code;
      if (code) {
        this.onGesture();
        this.net.send({ t: 'lobby_join', code });
      }
    });
    this.refreshButtons();
  }

  show(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
    if (v) {
      void this.refreshBoard();
      this.net.send({ t: 'lobby_list' });
      this.timers.push(window.setInterval(() => void this.refreshBoard(), 10000), window.setInterval(() => this.net.send({ t: 'lobby_list' }), 3000));
    } else {
      this.timers.forEach((t) => window.clearInterval(t));
      this.timers = [];
    }
  }

  setCallsign(name: string): void {
    (this.el.name as HTMLInputElement).value = name;
  }

  setStatus(s: 'connecting' | 'online' | 'offline'): void {
    this.online = s === 'online';
    this.el.conn!.textContent = s === 'online' ? `ONLINE · ${this.net.username.toUpperCase()}` : s.toUpperCase();
    this.el.conn!.className = `conn ${s}`;
    this.refreshButtons();
  }

  setProfile(username: string, st: PlayerStats): void {
    this.el.profile!.classList.remove('hidden');
    this.el.profile!.innerHTML = `OPERATOR <b>${esc(username.toUpperCase())}</b><br/>KILLS <b>${st.kills}</b> · DEATHS <b>${st.deaths}</b> · ACC <b>${Math.round(st.accuracy * 100)}%</b><br/>MATCHES <b>${st.matches_played}</b> · WINS <b>${st.wins}</b> · RESCUES <b>${st.hostages_rescued}</b>`;
  }

  setError(msg: string): void {
    this.el.err!.textContent = msg;
  }

  private refreshButtons(): void {
    const inRoom = this.room !== null;
    const isHost = inRoom && this.room!.hostId === this.net.pid;
    (this.el.connect as HTMLButtonElement).disabled = this.online;
    (this.el.connect as HTMLButtonElement).textContent = this.online ? 'CONNECTED' : 'CONNECT';
    for (const id of ['create', 'join', 'quick']) (this.el[id] as HTMLButtonElement).disabled = !this.online || inRoom;
    (this.el.deploy as HTMLButtonElement).disabled = !(isHost && this.room!.status === 'lobby');
    (this.el.leave as HTMLButtonElement).disabled = !inRoom;
  }

  update(m: Extract<ServerMsg, { t: 'lobby_state' }>): void {
    this.room = m;
    this.setError('');
    this.el.roomcode!.textContent = m.code;
    this.el.roster!.innerHTML = m.players
      .map(
        (p) =>
          `<div class="op${p.id === m.hostId ? ' host' : ''}"><span class="n">${esc(p.username.toUpperCase())}</span><span class="m">${p.id === this.net.pid ? 'YOU · ' : ''}${p.ready ? 'READY' : 'STANDBY'}</span></div>`,
      )
      .join('');
    this.refreshButtons();
    if (this.pendingQuick) {
      this.pendingQuick = false;
      if (m.hostId === this.net.pid && m.status === 'lobby') this.net.send({ t: 'lobby_start' });
    }
  }

  /** The room was left (or the connection dropped). */
  clearRoom(): void {
    this.room = null;
    this.el.roomcode!.textContent = '-----';
    this.el.roster!.innerHTML = '<div class="empty">Not in a room. Create one, join by code, or quick deploy.</div>';
    this.refreshButtons();
  }

  updateList(lobbies: LobbyInfo[]): void {
    const open = lobbies.filter((l) => l.status === 'lobby');
    this.el.rooms!.innerHTML = open.length
      ? open.map((l) => `<div class="room" data-code="${esc(l.room_code)}"><span><b>${esc(l.room_code)}</b> · ${esc(l.host_name.toUpperCase())}</span><span>${l.player_count}/${l.max_players}</span></div>`).join('')
      : '<div class="empty">No open rooms.</div>';
  }

  async refreshBoard(): Promise<void> {
    const [board, matches] = await Promise.all([fetchLeaderboard(10), fetchMatches(5)]);
    const me = this.net.username.toLowerCase();
    this.el.board!.innerHTML = board.length
      ? board
          .map(
            (r) =>
              `<tr class="${r.username.toLowerCase() === me ? 'me' : ''}${r.rank === 1 ? ' top' : ''}"><td>${r.rank}</td><td class="name">${esc(r.username.toUpperCase())}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.kd.toFixed(1)}</td><td>${Math.round(r.accuracy * 100)}%</td><td>${r.wins}</td><td>${r.hostages_rescued}</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="8" class="empty">No operators on record yet. Play a match to appear.</td></tr>';
    this.el.matches!.innerHTML = matches.length
      ? matches
          .map((m) => `<div class="m"><span>#${m.id}</span><span>${esc(m.room_code)}</span><span>${m.players.length} OP${m.players.length === 1 ? '' : 'S'}</span><span class="w">${m.winner_name && m.winner_name !== 'HOSTILES' ? `MVP ${esc(m.winner_name.toUpperCase())}` : 'FAILED'}</span></div>`)
          .join('')
      : '<div class="empty">No matches yet.</div>';
  }
}
