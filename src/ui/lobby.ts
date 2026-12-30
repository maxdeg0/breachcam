// Multiplayer screen (DOM): mode + map pick, quick match, the live room list, the room roster with its
// AI bots, the one-tap invite link, and the human-only leaderboard.
import { isMapId, MAP_LIST, MAPS } from '../../shared/map';
import type { LobbyBot, LobbyInfo, LobbyPlayer, PlayerStats, RoomMode, ServerMsg } from '../../shared/protocol';
import type { NetClient } from '../net/net';
import { fetchLeaderboard, fetchMatches, type LeaderboardRow, type MatchInfo } from './api';
import { headerHtml } from './header';
import { ICON } from './icons';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const MODE_LABEL: Record<string, string> = {
  tdm: 'TEAM DEATHMATCH',
  coop: 'CO-OP HOSTAGE RESCUE',
  classic: 'CLASSIC',
  campaign: 'CAMPAIGN',
};
export const MODE_BLURB: Record<string, string> = {
  tdm: 'Two teams, bots fill every empty slot. First to 20 kills.',
  coop: 'Squad up with AI operators: clear, rescue the hostage, extract.',
};
export const thumbUrl = (id: string): string => `/assets/maps/${id}.jpg`;

/** Leaderboard (real humans only, straight from the database) + recent matches. */
export async function renderBoard(board: HTMLElement, matches: HTMLElement, me: string): Promise<void> {
  const [rows, recent]: [LeaderboardRow[], MatchInfo[]] = await Promise.all([fetchLeaderboard(10), fetchMatches(5)]);
  const mine = me.toLowerCase();
  board.innerHTML = rows.length
    ? rows
        .map(
          (r) =>
            `<tr class="${r.username.toLowerCase() === mine ? 'me' : ''}${r.rank === 1 ? ' top' : ''}"><td class="rk">${String(r.rank).padStart(2, '0')}</td><td class="name">${esc(r.username.toUpperCase())}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.kd.toFixed(1)}</td><td>${Math.round(r.accuracy * 100)}%</td><td>${r.wins}</td><td>${r.hostages_rescued}</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="8" class="empty">No operators on record yet. Play a match to appear.</td></tr>';
  matches.innerHTML = recent.length
    ? recent
        .map(
          (m) =>
            `<div class="m"><span class="m-id">#${m.id}</span><span class="m-room">${esc(m.room_code)}</span><span class="m-mode">${esc(MODE_LABEL[m.mode] ?? m.mode)}</span><span class="m-ops">${m.players.length} OP${m.players.length === 1 ? '' : 'S'}</span><span class="m-w ${m.winner_name && m.winner_name !== 'HOSTILES' ? 'win' : 'loss'}">${m.winner_name && m.winner_name !== 'HOSTILES' ? `WIN ${esc(m.winner_name.toUpperCase())}` : 'FAILED'}</span></div>`,
        )
        .join('')
    : '<div class="empty">No matches yet.</div>';
}

export class Lobby {
  /** Called on any button click (lets the app unlock audio). */
  onGesture: () => void = () => {};
  onConnect: (callsign: string) => void = () => {};
  /** A match is about to be requested from a click (the app takes the pointer). */
  onPlay: () => void = () => {};
  /** Back to the main menu. */
  onBack: () => void = () => {};
  /** The lobby backdrop should show this map (local selection, no room yet). */
  onMapPreview: (id: string) => void = () => {};
  room: Extract<ServerMsg, { t: 'lobby_state' }> | null = null;
  /** Code of the last join attempt (used to word the error). */
  lastCode = '';
  private readonly el: Record<string, HTMLElement> = {};
  private queued: (() => void) | null = null;
  private selected = 'safehouse';
  private mode: RoomMode = 'tdm';
  private pendingSince = 0;
  private online = false;
  private connecting = false;
  private pendingQuick = false;
  private timers: number[] = [];
  private inviteTimer = 0;
  private callsign = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly net: NetClient,
  ) {
    try {
      const m = sessionStorage.getItem('breachcam.mode');
      if (m === 'tdm' || m === 'coop') this.mode = m;
    } catch {
      /* storage may be blocked */
    }
    root.innerHTML = `
      ${headerHtml('snd', 'MULTIPLAYER', 'SESSION BROWSER')}
      <div class="mp">
        <section class="mp-setup">
          <h2 class="lbl">01 // MODE</h2>
          <div class="modes" id="l-modes">
            <button type="button" class="mode" data-mode="tdm"><span class="mode-idx">A</span><b>TEAM DEATHMATCH</b><span>${esc(MODE_BLURB.tdm!)}</span></button>
            <button type="button" class="mode" data-mode="coop"><span class="mode-idx">B</span><b>CO-OP HOSTAGE RESCUE</b><span>${esc(MODE_BLURB.coop!)}</span></button>
          </div>
          <h2 class="lbl">02 // MAP</h2>
          <div class="maps" id="l-maps"></div>
          <div class="mp-go">
            <button type="button" class="btn primary big" id="l-quick">${ICON.bolt}<span>QUICK MATCH</span></button>
            <div class="mp-alt">
              <button type="button" class="btn" id="l-create">${ICON.plus}<span>CREATE ROOM</span></button>
              <div class="code"><input id="l-code" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false" aria-label="Room code" /><button type="button" class="btn" id="l-join">JOIN</button></div>
            </div>
            <p class="hint">Quick Match joins an open room for this mode and map, or opens one. AI bots fill every empty slot.</p>
            <div class="err" id="l-err" role="alert"></div>
          </div>
        </section>
        <section class="mp-rooms">
          <h2 class="lbl">OPEN ROOMS <span>LIVE · CLICK TO JOIN</span></h2>
          <div class="rooms" id="l-rooms"><div class="empty">No open rooms. Start one with QUICK MATCH.</div></div>
          <div class="roombox">
            <h2 class="lbl">YOUR ROOM <em id="l-roomcode">-----</em></h2>
            <div class="roster" id="l-roster"><div class="empty">Not in a room. QUICK MATCH, create a room, or join one from the list.</div></div>
            <div class="room-actions">
              <button type="button" class="btn primary big" id="l-deploy" disabled>${ICON.play}<span>DEPLOY</span></button>
              <div class="row">
                <button type="button" class="btn" id="l-invite" disabled>${ICON.link}<span>INVITE</span></button>
                <button type="button" class="btn ghost" id="l-leave" disabled>${ICON.exit}<span>LEAVE ROOM</span></button>
              </div>
            </div>
            <div class="invitebox hidden" id="l-invitebox">
              <label for="l-invlink" class="lbl">INVITE LINK — ANYONE WHO OPENS IT JOINS THIS ROOM</label>
              <input id="l-invlink" readonly aria-label="Invite link" />
              <div class="invmsg" id="l-invmsg" role="status"></div>
            </div>
          </div>
        </section>
      </div>`;
    for (const n of root.querySelectorAll<HTMLElement>('[id^="l-"]')) this.el[n.id.slice(2)] = n;
    const click = (id: string, fn: () => void): void =>
      this.el[id]!.addEventListener('click', () => {
        this.onGesture();
        fn();
      });
    click('back', () => this.onBack());
    click('quick', () =>
      this.whenOnline(() => {
        this.pendingQuick = true;
        this.pendingSince = Date.now();
        this.net.send({ t: 'lobby_quickjoin', map: this.selected, mode: this.mode });
      }),
    );
    click('create', () => this.whenOnline(() => this.net.send({ t: 'lobby_create', map: this.selected, mode: this.mode })));
    click('join', () => {
      const code = (this.el.code as HTMLInputElement).value.trim().toUpperCase();
      if (code.length !== 5) {
        this.setError('Room codes are 5 characters.');
        return;
      }
      this.lastCode = code;
      this.whenOnline(() => this.net.send({ t: 'lobby_join', code }));
    });
    click('deploy', () => {
      this.onPlay(); // Safari only grants pointer lock during the click itself
      this.net.send({ t: 'lobby_start' });
    });
    click('leave', () => this.net.send({ t: 'lobby_leave' }));
    click('invite', () => void this.invite());
    this.el.maps!.innerHTML = MAP_LIST.map((m, i) => `<button type="button" class="map" data-map="${esc(m.id)}"><img src="${thumbUrl(m.id)}" alt="" loading="lazy" /><span class="map-shade"></span><span class="map-idx">${String(i + 1).padStart(2, '0')}</span><span class="map-text"><b>${esc(m.title.toUpperCase())}</b><span>${esc(m.description)}</span></span></button>`).join('');
    this.el.maps!.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.map')?.dataset.map;
      if (!id || !isMapId(id)) return;
      this.onGesture();
      this.selected = id;
      try {
        sessionStorage.setItem('breachcam.map', id);
      } catch {
        /* storage may be blocked */
      }
      this.paintMaps();
      if (this.room && this.room.status === 'lobby') {
        if (this.room.hostId === this.net.pid) this.net.send({ t: 'lobby_setmap', map: id });
        else this.setError('Only the room host can change the map.');
      } else if (!this.room) this.onMapPreview(id);
    });
    this.el.modes!.addEventListener('click', (e) => {
      const mode = (e.target as HTMLElement).closest<HTMLElement>('.mode')?.dataset.mode;
      if (mode !== 'tdm' && mode !== 'coop') return;
      this.onGesture();
      this.setMode(mode);
      if (this.room && this.room.status === 'lobby') {
        if (this.room.hostId === this.net.pid) this.net.send({ t: 'lobby_setmode', mode });
        else this.setError('Only the room host can change the mode.');
      }
    });
    this.el.rooms!.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLElement).click();
    });
    this.el.rooms!.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.room');
      const code = row?.dataset.code;
      if (!code || row!.classList.contains('closed')) return;
      this.onGesture();
      this.lastCode = code;
      this.whenOnline(() => this.net.send({ t: 'lobby_join', code }));
    });
    this.paintMaps();
    this.paintModes();
    this.refreshButtons();
  }

  // ------------------------------------------------------------------ connection
  /** The callsign actions use while offline (kept in sync with the main menu's input). */
  defaultName = '';

  /** Connect (or switch callsign) from the main menu. Returns false when the name is not usable. */
  connect(name: string): boolean {
    const clean = name.trim();
    if (!/^[A-Za-z0-9_-]{2,16}$/.test(clean)) {
      this.setError('Callsign: 2-16 characters (letters, digits, _ or -).');
      return false;
    }
    this.defaultName = clean;
    this.setError('');
    if (this.online && this.net.ready && this.net.username === clean) return true;
    if (this.online && this.room) {
      this.setError('Leave your room before changing your callsign.');
      return false;
    }
    if (!(this.connecting && this.net.username === clean)) this.onConnect(clean);
    return false;
  }

  /** Run `action` once connected (connecting first, with the default callsign, if needed). */
  whenOnline(action: () => void): void {
    if (this.online && this.net.ready) {
      action();
      return;
    }
    if (!this.connect(this.defaultName || 'VIPER-' + Math.floor(100 + Math.random() * 900))) return;
    this.queued = action;
  }

  /** Map used for the next room this client opens. */
  get map(): string {
    return this.selected;
  }

  set map(id: string) {
    if (!isMapId(id)) return;
    this.selected = id;
    this.paintMaps();
  }

  /** Mode used for the next room this client opens. */
  get selectedMode(): RoomMode {
    return this.mode;
  }

  setMode(mode: RoomMode): void {
    this.mode = mode;
    try {
      sessionStorage.setItem('breachcam.mode', mode);
    } catch {
      /* storage may be blocked */
    }
    this.paintModes();
  }

  private paintMaps(): void {
    const current = this.room?.map ?? this.selected;
    for (const b of this.el.maps!.querySelectorAll<HTMLElement>('.map')) b.classList.toggle('sel', b.dataset.map === current);
  }

  private paintModes(): void {
    const current = this.room && this.room.mode !== 'classic' ? this.room.mode : this.mode;
    for (const b of this.el.modes!.querySelectorAll<HTMLElement>('.mode')) b.classList.toggle('sel', b.dataset.mode === current);
  }

  show(v: boolean): void {
    if (v && this.timers.length) {
      this.root.classList.remove('hidden');
      return;
    }
    this.root.classList.toggle('hidden', !v);
    if (v) {
      this.net.send({ t: 'lobby_list' });
      this.timers.push(window.setInterval(() => this.net.send({ t: 'lobby_list' }), 8000));
    } else {
      this.timers.forEach((t) => window.clearInterval(t));
      this.timers = [];
    }
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setCallsign(name: string): void {
    this.callsign = name;
    this.defaultName = name;
    this.refreshButtons();
  }

  setStatus(s: 'connecting' | 'online' | 'offline'): void {
    this.online = s === 'online';
    this.connecting = s === 'connecting';
    if (this.online) this.setError('');
    const conn = document.getElementById('snd-conn');
    if (conn) {
      conn.textContent = s === 'online' ? `ONLINE · ${this.net.username.toUpperCase()}` : s.toUpperCase();
      conn.className = `conn ${s}`;
    }
    this.refreshButtons();
    if (this.online && this.queued) {
      const action = this.queued;
      this.queued = null;
      // Send after the welcome handler finishes any URL-based room setup.
      queueMicrotask(() => {
        if (this.net.ready) action();
      });
    }
  }

  setProfile(username: string, st: PlayerStats): void {
    void username;
    void st;
  }

  cancelPendingPlay(): void {
    this.pendingQuick = false;
    this.pendingSince = 0;
  }

  setError(msg: string): void {
    this.el.err!.textContent = msg;
  }

  /** The last message shown in the error line. */
  get error(): string {
    return this.el.err!.textContent ?? '';
  }

  private refreshButtons(): void {
    const inRoom = this.room !== null;
    const isHost = inRoom && this.room!.hostId === this.net.pid;
    const waiting = inRoom && this.room!.status !== 'lobby';
    (this.el.quick as HTMLButtonElement).disabled = inRoom;
    for (const id of ['create', 'join']) (this.el[id] as HTMLButtonElement).disabled = inRoom;
    (this.el.deploy as HTMLButtonElement).disabled = !(isHost && this.room!.status === 'lobby');
    (this.el.deploy as HTMLButtonElement).querySelector('span')!.textContent = !inRoom ? 'DEPLOY' : waiting ? 'MATCH IN PROGRESS' : isHost ? 'DEPLOY' : 'WAITING FOR HOST';
    (this.el.leave as HTMLButtonElement).disabled = !inRoom;
    (this.el.invite as HTMLButtonElement).disabled = !inRoom;
  }

  // ------------------------------------------------------------------ room
  private op(p: LobbyPlayer, hostId: number): string {
    const you = p.id === this.net.pid;
    return `<div class="op${p.id === hostId ? ' host' : ''}${you ? ' me' : ''}"><span class="n">${esc(p.username.toUpperCase())}</span><span class="m">${you ? 'YOU' : p.id === hostId ? 'HOST' : p.ready ? 'READY' : 'OPERATOR'}</span></div>`;
  }

  private bot(b: LobbyBot): string {
    return `<div class="op bot"><span class="n">${esc(b.username)}</span><span class="m">${ICON.bot}AI</span></div>`;
  }

  private team(title: string, cls: string, humans: LobbyPlayer[], bots: LobbyBot[], hostId: number): string {
    return `<div class="team ${cls}"><h3>${title} <span>${humans.length + bots.length}</span></h3>${humans.map((p) => this.op(p, hostId)).join('')}${bots.map((b) => this.bot(b)).join('')}</div>`;
  }

  update(m: Extract<ServerMsg, { t: 'lobby_state' }>): void {
    this.room = m;
    this.setError('');
    this.el.roomcode!.textContent = m.code;
    this.paintMaps();
    this.paintModes();
    const players = m.players;
    if (m.mode === 'tdm') {
      this.el.roster!.innerHTML =
        `<div class="teams">${this.team('BLUE TEAM', 'blue', players.filter((p) => p.team === 0), botsOf(m, 0), m.hostId)}${this.team('RED TEAM', 'red', players.filter((p) => p.team === 1), botsOf(m, 1), m.hostId)}</div>` +
        `<div class="hint">${esc(MODE_LABEL.tdm!)} · ${esc((MAPS[m.map]?.title ?? m.map).toUpperCase())} · ${players.length} HUMAN${players.length === 1 ? '' : 'S'}, ${m.bots.length} BOTS</div>`;
    } else if (m.mode === 'coop') {
      this.el.roster!.innerHTML =
        this.team('RESCUE TEAM', 'blue', players, m.bots, m.hostId) + `<div class="hint">${esc(MODE_LABEL.coop!)} · ${esc((MAPS[m.map]?.title ?? m.map).toUpperCase())} · HOSTILES HOLD THE BUILDING</div>`;
    } else {
      this.el.roster!.innerHTML =
        `<div class="op"><span class="n">MAP</span><span class="m">${esc((MAPS[m.map]?.title ?? m.map).toUpperCase())}</span></div>` + players.map((p) => this.op(p, m.hostId)).join('');
    }
    // the invite link is always on screen while in a room
    (this.el.invlink as HTMLInputElement).value = `${location.origin}/?room=${m.code}`;
    this.el.invitebox!.classList.toggle('hidden', false);
    this.el.invmsg!.textContent = '';
    this.refreshButtons();
    if (this.pendingQuick) {
      this.pendingQuick = false;
      if (this.pendingSince && Date.now() - this.pendingSince > 15000) {
        this.pendingSince = 0;
        return;
      }
      this.pendingSince = 0;
    }
  }

  /** The room was left (or the connection dropped). */
  clearRoom(): void {
    this.room = null;
    this.paintMaps();
    this.paintModes();
    this.el.roomcode!.textContent = '-----';
    this.el.roster!.innerHTML = '<div class="empty">Not in a room. QUICK MATCH, create a room, or join one from the list.</div>';
    this.el.invitebox!.classList.add('hidden');
    this.el.invmsg!.textContent = '';
    this.refreshButtons();
  }

  updateList(lobbies: LobbyInfo[], online: number): void {
    this.el.online!.textContent = `${online} PLAYER${online === 1 ? '' : 'S'} ONLINE`;
    this.el.online!.classList.toggle('live', online > 0);
    const status = (l: LobbyInfo): [string, string] => {
      if (l.status === 'ended') return ['ENDED', 'ended'];
      if (l.status === 'countdown') return ['STARTING', 'live'];
      if (l.status === 'live') return [l.joinable ? 'IN MATCH · JOIN' : 'IN MATCH', 'live'];
      return l.joinable ? ['OPEN', 'open'] : ['FULL', 'closed'];
    };
    this.el.rooms!.innerHTML = lobbies.length
      ? lobbies
          .map((l) => {
            const [label, cls] = status(l);
            return `<div class="room${l.joinable ? '' : ' closed'}" data-code="${esc(l.room_code)}" role="button" tabindex="0" aria-label="Join room ${esc(l.room_code)}">
              <img src="${thumbUrl(l.map_name)}" alt="" loading="lazy" />
              <div class="r-main"><b>${esc(l.room_code)}</b> <span class="r-host">${esc(l.host_name.toUpperCase())}</span><span class="r-sub">${esc((MAPS[l.map_name]?.title ?? l.map_name).toUpperCase())} · ${esc(MODE_LABEL[l.mode] ?? l.mode)}</span></div>
              <div class="r-num"><span><b>${l.humans}</b>/${l.max_players} HUMANS</span><span><b>${l.bots}</b> BOTS</span></div>
              <div class="r-status ${cls}">${label}</div></div>`;
          })
          .join('')
      : '<div class="empty">No open rooms. Start one with QUICK MATCH.</div>';
  }

  /** One tap: copy the room link (clipboard API, then a selection fallback) and say so. */
  private async invite(): Promise<void> {
    if (!this.room) return;
    const url = `${location.origin}/?room=${this.room.code}`;
    const input = this.el.invlink as HTMLInputElement;
    input.value = url;
    this.el.invitebox!.classList.remove('hidden');
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      /* clipboard blocked (insecure context, permission): fall back below */
    }
    if (!copied) {
      input.focus();
      input.select();
      input.setSelectionRange(0, url.length);
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
    }
    this.el.invmsg!.textContent = copied ? 'LINK COPIED — SEND IT TO A FRIEND' : 'LINK SELECTED — PRESS CTRL+C (OR LONG-PRESS → COPY)';
    this.el.invitebox!.classList.toggle('ok', copied);
    this.el.invmsg!.classList.toggle('ok', copied);
    this.el.invite!.querySelector('span')!.textContent = copied ? 'COPIED' : 'INVITE';
    this.el.invite!.classList.toggle('ok', copied);
    window.clearTimeout(this.inviteTimer);
    this.inviteTimer = window.setTimeout(() => {
      this.el.invite!.querySelector('span')!.textContent = 'INVITE';
      this.el.invite!.classList.remove('ok');
    }, 2500);
  }
}

function botsOf(m: Extract<ServerMsg, { t: 'lobby_state' }>, team: number): LobbyBot[] {
  return m.bots.filter((b) => b.team === team);
}
