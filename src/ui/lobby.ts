// Dark tactical lobby overlay: callsign, create/join/quick deploy, live roster, leaderboard.
import { isMapId, MAP_LIST, MAPS } from '../../shared/map';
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
  onPlay: () => void = () => {};
  /** The operator wants the single-player campaign (mission select + briefing). */
  onCampaign: () => void = () => {};
  /** The lobby backdrop should show this map (local selection, no room yet). */
  onMapPreview: (id: string) => void = () => {};
  private queued: (() => void) | null = null;
  private selected = 'safehouse';
  private pendingSince = 0;
  private online = false;
  private pendingQuick = false;
  private timers: number[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly net: NetClient,
  ) {
    root.innerHTML = `
      <div class="lobby-head"><div class="brand">BREACH<b>CAM</b></div><div class="tag">AXON-SIM // TACTICAL BODYCAM</div><div class="conn" id="l-conn">OFFLINE</div>
        <div class="head-actions">
          <button type="button" class="btn ghost mini" id="snd-mute" aria-pressed="false">AUDIO ON</button>
          <button type="button" class="btn ghost mini" id="snd-settings">SETTINGS</button>
          <button type="button" class="btn ghost mini" id="snd-credits">CREDITS</button>
        </div></div>
      <div class="lobby-main">
        <section class="panel">
          <h2>OPERATOR</h2>
          <label for="l-name">CALLSIGN</label>
          <input id="l-name" maxlength="16" placeholder="VIPER" autocomplete="off" spellcheck="false" />
          <button class="btn primary big" id="l-campaign">CAMPAIGN</button>
          <button class="btn big" id="l-play">PLAY NOW</button>
          <button class="btn" id="l-connect">CONNECT</button>
          <div class="profile hidden" id="l-profile"></div>
          <h2>MAP <span class="sub">PICK ONE</span></h2>
          <div class="maps" id="l-maps"></div>
          <h2>DEPLOY</h2>
          <button class="btn" id="l-create">CREATE ROOM</button>
          <div class="row" style="margin-top:8px"><input id="l-code" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false" /><button class="btn" id="l-join" style="margin-top:0;width:110px">JOIN</button></div>
          <button class="btn" id="l-quick">QUICK DEPLOY</button>
          <div class="err" id="l-err"></div>
          <h2>OPEN ROOMS <span class="sub">CLICK TO JOIN</span></h2>
          <div class="rooms" id="l-rooms"><div class="empty">No open rooms.</div></div>
        </section>
        <section class="panel">
          <h2>ROOM <span class="sub">NODE.JS SESSION SERVER</span> <em id="l-roomcode">-----</em></h2>
          <div class="roster" id="l-roster"><div class="empty">Not in a room. Create one, join by code, or quick deploy.</div></div>
          <button class="btn primary big" id="l-deploy" disabled>DEPLOY</button>
          <button class="btn ghost" id="l-leave" disabled>LEAVE ROOM</button>
          <div class="hint">REAL-TIME MULTIPLAYER · WEBSOCKET SYNCHRONIZATION OF MOVEMENT AND SHOTS</div>
          <div class="hint">WASD MOVE · SHIFT SPRINT · C CROUCH · LMB FIRE · RMB AIM<br />R RELOAD · F FLASHLIGHT · E SECURE HOSTAGE · ESC RELEASE MOUSE</div>
        </section>
        <section class="panel">
          <h2>LEADERBOARD <span class="sub">LIVE FROM DB</span></h2>
          <table><thead><tr><th>#</th><th>CALLSIGN</th><th>K</th><th>D</th><th>K/D</th><th>ACC</th><th>W</th><th>RESCUES</th></tr></thead><tbody id="l-board"></tbody></table>
          <h2>RECENT MATCHES <span class="sub">SAVED IN SQLITE</span></h2>
          <div class="matches" id="l-matches"><div class="empty">No matches yet.</div></div>
        </section>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="l-"]')) this.el[n.id.slice(2)] = n;
    const click = (id: string, fn: () => void): void =>
      this.el[id]!.addEventListener('click', () => {
        this.onGesture();
        fn();
      });
    click('connect', () => { this.ensureOnline(); });
    click('campaign', () => this.onCampaign());
    click('play', () => {
      this.onPlay();
      this.whenOnline(() => {
        if (this.room) {
          if (this.room.hostId === this.net.pid && this.room.status === 'lobby') this.net.send({ t: 'lobby_start' });
          else this.setError('Waiting for the room host to deploy. You can leave this room to start your own match.');
          return;
        }
        // Create a fresh room so a single click always starts a match.
        this.pendingQuick = true;
        this.pendingSince = Date.now();
        this.net.send({ t: 'lobby_create', map: this.selected });
      });
    });
        this.el.name!.addEventListener('input', () => this.refreshButtons());
    this.el.name!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') this.el.connect!.click();
    });
    this.el.maps!.innerHTML = MAP_LIST.map((m) => `<button class="map" data-map="${esc(m.id)}"><b>${esc(m.title.toUpperCase())}</b><span>${esc(m.description)}</span></button>`).join('');
    this.el.maps!.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.map')?.dataset.map;
      if (!id || !isMapId(id)) return;
      this.onGesture();
      this.selected = id;
      try { sessionStorage.setItem('breachcam.map', id); } catch { /* storage may be blocked */ }
      this.paintMaps();
      if (this.room && this.room.status === 'lobby' && this.room.hostId === this.net.pid) this.net.send({ t: 'lobby_setmap', map: id });
      else if (this.room) this.setError('Only the room host can change the map.');
      else this.onMapPreview(id);
    });
    click('create', () => this.whenOnline(() => this.net.send({ t: 'lobby_create', map: this.selected })));
    click('join', () => {
      const code = (this.el.code as HTMLInputElement).value.trim().toUpperCase();
      if (code.length !== 5) {
        this.setError('Room codes are 5 characters.');
        return;
      }
      this.whenOnline(() => this.net.send({ t: 'lobby_join', code }));
    });
    click('quick', () => {
      this.whenOnline(() => {
        this.pendingQuick = true;
        this.pendingSince = Date.now();
        this.net.send({ t: 'lobby_quickjoin', map: this.selected });
      });
    });
    click('deploy', () => this.net.send({ t: 'lobby_start' }));
    click('leave', () => this.net.send({ t: 'lobby_leave' }));
    this.el.rooms!.addEventListener('click', (e) => {
      const code = (e.target as HTMLElement).closest<HTMLElement>('.room')?.dataset.code;
      if (code) {
        this.onGesture();
        this.whenOnline(() => this.net.send({ t: 'lobby_join', code }));
      }
    });
    this.paintMaps();
    this.refreshButtons();
  }

  /** Run `action` once the callsign in the input is connected (connecting first if needed). */
  whenOnline(action: () => void): void {
    if (this.ensureOnline()) action();
    else this.queued = this.connecting ? action : null;
  }

  private connecting = false;

  private ensureOnline(): boolean {
    const input = this.el.name as HTMLInputElement;
    let name = input.value.trim();
    if (!name) {
      name = this.defaultName || 'VIPER-' + Math.floor(100 + Math.random() * 900);
      input.value = name;
    }
    if (!/^[A-Za-z0-9_-]{2,16}$/.test(name)) {
      this.setError('Callsign: 2-16 characters (letters, digits, _ or -).');
      return false;
    }
    this.setError('');
    if (this.online && this.net.ready && this.net.username === name) return true;
    if (this.online && this.room) {
      input.value = this.net.username;
      this.setError('Leave your room before changing your callsign.');
      return false;
    }
    if (!(this.connecting && this.net.username === name)) this.onConnect(name);
    return false;
  }

  defaultName = '';

  /** Map used for the next room this client creates. */
  get map(): string {
    return this.selected;
  }

  set map(id: string) {
    if (!isMapId(id)) return;
    this.selected = id;
    this.paintMaps();
  }

  private paintMaps(): void {
    const current = this.room?.map ?? this.selected;
    for (const b of this.el.maps!.querySelectorAll<HTMLElement>('.map')) b.classList.toggle('sel', b.dataset.map === current);
  }

  show(v: boolean): void {
    if (v && this.timers.length) {
      void this.refreshBoard();
      this.net.send({ t: 'lobby_list' });
      this.root.classList.remove('hidden');
      return;
    }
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
    this.connecting = s === 'connecting';
    if (this.online) {
      this.setError('');
    }
    this.el.conn!.textContent = s === 'online' ? `ONLINE · ${this.net.username.toUpperCase()}` : s.toUpperCase();
    this.el.conn!.className = `conn ${s}`;
    this.refreshButtons();
    if (this.online && this.queued) {
      const action = this.queued;
      this.queued = null;
      // Send after the welcome handler finishes any URL-based room setup.
      queueMicrotask(() => { if (this.net.ready) action(); });
    }
  }

  setProfile(username: string, st: PlayerStats): void {
    this.el.profile!.classList.remove('hidden');
    this.el.profile!.innerHTML = `OPERATOR <b>${esc(username.toUpperCase())}</b><br/>KILLS <b>${st.kills}</b> · DEATHS <b>${st.deaths}</b> · ACC <b>${Math.round(st.accuracy * 100)}%</b><br/>MATCHES <b>${st.matches_played}</b> · WINS <b>${st.wins}</b> · RESCUES <b>${st.hostages_rescued}</b>`;
  }

  cancelPendingPlay(): void {
    this.pendingQuick = false;
    this.pendingSince = 0;
  }

  setError(msg: string): void {
    this.el.err!.textContent = msg;
  }

  /** The last message shown in the lobby's error line. */
  get error(): string {
    return this.el.err!.textContent ?? '';
  }

  private refreshButtons(): void {
    const inRoom = this.room !== null;
    const isHost = inRoom && this.room!.hostId === this.net.pid;
    (this.el.connect as HTMLButtonElement).disabled = this.connecting || (this.online && inRoom);
    (this.el.connect as HTMLButtonElement).textContent = this.connecting ? 'CONNECTING…' : this.online ? ((this.el.name as HTMLInputElement).value.trim() === this.net.username ? 'CONNECTED' : 'UPDATE CALLSIGN') : 'CONNECT';
    (this.el.play as HTMLButtonElement).disabled = inRoom && this.room!.status !== 'lobby';
    for (const id of ['create', 'join', 'quick']) (this.el[id] as HTMLButtonElement).disabled = inRoom;
    (this.el.deploy as HTMLButtonElement).disabled = !(isHost && this.room!.status === 'lobby');
    (this.el.leave as HTMLButtonElement).disabled = !inRoom;
  }

  update(m: Extract<ServerMsg, { t: 'lobby_state' }>): void {
    this.room = m;
    this.setError('');
    this.el.roomcode!.textContent = m.code;
    this.paintMaps();
    this.el.roster!.innerHTML =
      `<div class="op"><span class="n">MAP</span><span class="m">${esc((MAPS[m.map]?.title ?? m.map).toUpperCase())}</span></div>` +
      m.players
      .map(
        (p) =>
          `<div class="op${p.id === m.hostId ? ' host' : ''}"><span class="n">${esc(p.username.toUpperCase())}</span><span class="m">${p.id === this.net.pid ? 'YOU · ' : ''}${p.ready ? 'READY' : 'STANDBY'}</span></div>`,
      )
      .join('');
    this.refreshButtons();
    if (this.pendingQuick) {
      this.pendingQuick = false;
      if (this.pendingSince && Date.now() - this.pendingSince > 15000) {
        this.pendingSince = 0;
        return;
      }
      this.pendingSince = 0;
      if (m.hostId === this.net.pid && m.status === 'lobby') this.net.send({ t: 'lobby_start' });
    }
  }

  /** The room was left (or the connection dropped). */
  clearRoom(): void {
    this.room = null;
    this.paintMaps();
    this.el.roomcode!.textContent = '-----';
    this.el.roster!.innerHTML = '<div class="empty">Not in a room. Create one, join by code, or quick deploy.</div>';
    this.refreshButtons();
  }

  updateList(lobbies: LobbyInfo[]): void {
    const open = lobbies.filter((l) => l.status === 'lobby');
    this.el.rooms!.innerHTML = open.length
      ? open.map((l) => `<div class="room" data-code="${esc(l.room_code)}"><span><b>${esc(l.room_code)}</b> · ${esc(l.host_name.toUpperCase())}</span><span>${esc((MAPS[l.map_name]?.title ?? l.map_name).toUpperCase())} · ${l.player_count}/${l.max_players}</span></div>`).join('')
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
