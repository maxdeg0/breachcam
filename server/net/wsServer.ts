// WebSocket front door: connection handling, validation, rate limiting, message routing.
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_MSGS_PER_SEC, MAX_STRIKES, MAX_WS_PAYLOAD, WEAPON } from '../../shared/constants.js';
import { parseClientMsg, type ServerMsg } from '../../shared/protocol.js';
import { CONFIG } from '../config.js';
import type { Repo, PlayerRow } from '../db/repo.js';
import { toStats } from '../db/repo.js';
import type { PlayerState } from '../sim/matchSession.js';
import type { LobbyManager } from './lobbyManager.js';

interface Conn {
  ws: WebSocket;
  player: PlayerState | null;
  strikes: number;
  tokens: number;
  lastRefill: number;
  alive: boolean;
}

function makePlayer(row: PlayerRow): PlayerState {
  return {
    id: row.id,
    username: row.username,
    roomCode: null,
    ready: false,
    connected: true,
    spawnIndex: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    flags: 0,
    hp: 100,
    dead: false,
    respawnAt: 0,
    ammo: WEAPON.mag,
    reserve: WEAPON.reserve,
    reloadEndsAt: 0,
    reloadFillAt: 0,
    reloadFilled: false,
    lastShotAt: 0,
    lastFireId: 0,
    lastStateAt: 0,
    kills: 0,
    deaths: 0,
    shotsFired: 0,
    shotsHit: 0,
    rescued: false,
    damageTaken: 0,
    team: 0,
    bot: false,
  };
}

const ERRORS: Record<string, string> = {
  HELLO_REQUIRED: 'Send hello with your callsign first.',
  BAD_USERNAME: 'Callsign must be 2-16 characters: letters, digits, _ or -.',
  BAD_MESSAGE: 'Malformed message.',
  RATE_LIMIT: 'Too many messages.',
  NOT_IN_ROOM: 'You are not in a room.',
  NOT_HOST: 'Only the room host can deploy.',
  BAD_MAP: 'Unknown map.',
  ROOM_NOT_FOUND: 'No room with that code.',
  ROOM_FULL: 'That room is full.',
  ROOM_LOCKED: 'That match is already in progress.',
  ROOM_CLOSED: 'That round has ended. Ask the host for a rematch.',
  BAD_MODE: 'Unknown game mode.',
  BAD_MISSION: 'Unknown mission.',
  MISSION_LOCKED: 'Complete the previous mission to unlock this one.',
};

export class WsServer {
  private readonly wss: WebSocketServer;
  private readonly conns = new Set<Conn>();
  private readonly byPlayer = new Map<number, Conn>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    server: HttpServer,
    private readonly repo: Repo,
    private readonly lobbies: LobbyManager,
  ) {
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_WS_PAYLOAD });
    this.wss.on('connection', (ws) => this.onConnection(ws));
    this.heartbeat = setInterval(() => {
      for (const c of this.conns) {
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        c.ws.ping();
      }
    }, 15000);
    // room lists are pushed: whenever a room changes, and twice a second for the players-online count
    lobbies.onChange = () => this.scheduleLobbyList();
    this.lobbyTimer = setInterval(() => this.pushLobbyList(), 2000);
  }

  private lobbyTimer: NodeJS.Timeout | null = null;
  private lobbyPush: NodeJS.Timeout | null = null;

  private scheduleLobbyList(): void {
    if (this.lobbyPush) return;
    this.lobbyPush = setTimeout(() => {
      this.lobbyPush = null;
      this.pushLobbyList();
    }, 60);
  }

  /** Everyone connected gets the open rooms and the number of players online. */
  private pushLobbyList(): void {
    const msg: ServerMsg = { t: 'lobby_list', lobbies: this.lobbies.lobbyInfo(), online: this.online };
    const text = JSON.stringify(msg);
    for (const c of this.conns) if (c.player && c.ws.readyState === 1) c.ws.send(text);
  }

  get online(): number {
    return this.byPlayer.size;
  }

  send = (playerId: number, msg: ServerMsg): void => {
    const c = this.byPlayer.get(playerId);
    if (c && c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
  };

  private error(c: Conn, code: string): void {
    this.sendRaw(c, { t: 'error', code, message: ERRORS[code] ?? code });
  }

  private sendRaw(c: Conn, msg: ServerMsg): void {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
  }

  private strike(c: Conn, code: string): void {
    c.strikes++;
    this.error(c, code);
    if (c.strikes >= MAX_STRIKES) c.ws.close(4002, 'protocol violation');
  }

  private onConnection(ws: WebSocket): void {
    const c: Conn = { ws, player: null, strikes: 0, tokens: MAX_MSGS_PER_SEC, lastRefill: Date.now(), alive: true };
    this.conns.add(c);
    ws.on('pong', () => (c.alive = true));
    ws.on('message', (data) => this.onMessage(c, String(data)));
    ws.on('close', () => {
      if (c.player) {
        this.lobbies.leave(c.player);
        if (this.byPlayer.get(c.player.id) === c) this.byPlayer.delete(c.player.id);
      }
      this.conns.delete(c);
      this.scheduleLobbyList();
    });
    ws.on('error', () => ws.terminate());
  }

  private onMessage(c: Conn, text: string): void {
    const now = Date.now();
    c.tokens = Math.min(MAX_MSGS_PER_SEC, c.tokens + ((now - c.lastRefill) / 1000) * MAX_MSGS_PER_SEC);
    c.lastRefill = now;
    if (c.tokens < 1) {
      this.error(c, 'RATE_LIMIT');
      return;
    }
    c.tokens -= 1;

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      this.strike(c, 'BAD_MESSAGE');
      return;
    }
    if (typeof raw !== 'object' || raw === null) {
      this.strike(c, 'BAD_MESSAGE');
      return;
    }

    if (!c.player) {
      const m = parseClientMsg(raw);
      if (!m || m.t !== 'hello') {
        this.error(c, (raw as { t?: unknown }).t === 'hello' ? 'BAD_USERNAME' : 'HELLO_REQUIRED');
        return;
      }
      const row = this.repo.getOrCreatePlayer(m.username);
      const old = this.byPlayer.get(row.id);
      if (old && old !== c) old.ws.close(4003, 'replaced by a newer connection');
      c.player = makePlayer(row);
      this.byPlayer.set(row.id, c);
      this.sendRaw(c, {
        t: 'welcome',
        pid: row.id,
        username: row.username,
        stats: toStats(row),
        cfg: { tick: CONFIG.tickRate, snap: CONFIG.snapRate, maxPlayers: CONFIG.maxPlayers },
        serverTime: now,
      });
      this.scheduleLobbyList();
      return;
    }

    const m = parseClientMsg(raw);
    if (!m) {
      this.strike(c, 'BAD_MESSAGE');
      return;
    }
    const p = c.player;
    if (p && (m.t === 'lobby_create' || m.t === 'lobby_join' || m.t === 'lobby_leave' || m.t === 'lobby_start' || m.t === 'lobby_quickjoin' || m.t === 'lobby_setmap' || m.t === 'lobby_setmode' || m.t === 'lobby_rematch' || m.t === 'lobby_return')) {
      console.log('[session] ' + new Date().toISOString() + ' ' + p.username + ' ' + m.t + (p.roomCode ? ' room=' + p.roomCode : ''));
    }
    switch (m.t) {
      case 'hello':
        this.sendRaw(c, { t: 'error', code: 'ALREADY_IDENTIFIED', message: 'Already identified.' });
        break;
      case 'lobby_create':
        this.lobbies.leave(p);
        this.lobbies.create(p, m.map, m.code, null, m.mode ?? 'classic');
        break;
      case 'lobby_join': {
        this.lobbies.leave(p);
        const err = this.lobbies.join(p, m.code);
        if (err) this.error(c, err);
        break;
      }
      case 'lobby_quickjoin':
        this.lobbies.leave(p);
        this.lobbies.quickJoin(p, m.map, m.mode ?? 'classic');
        break;
      case 'lobby_setmap': {
        const err = this.lobbies.setMap(p, m.map);
        if (err) this.error(c, err);
        break;
      }
      case 'lobby_setmode': {
        const err = this.lobbies.setMode(p, m.mode);
        if (err) this.error(c, err);
        break;
      }
      case 'lobby_rematch': {
        const err = this.lobbies.rematch(p);
        if (err) this.error(c, err);
        break;
      }
      case 'campaign_start': {
        const err = this.lobbies.startMission(p, m.mission);
        if (err) this.error(c, err);
        break;
      }
      case 'lobby_leave':
        this.lobbies.leave(p);
        this.sendRaw(c, { t: 'lobby_left' });
        this.pushLobbyList();
        break;
      case 'lobby_start': {
        const err = this.lobbies.start(p);
        if (err) this.error(c, err);
        break;
      }
      case 'lobby_ready': {
        p.ready = m.ready;
        const room = this.lobbies.roomOf(p);
        if (room) this.lobbies.broadcastState(room);
        break;
      }
      case 'lobby_list':
        this.sendRaw(c, { t: 'lobby_list', lobbies: this.lobbies.lobbyInfo(), online: this.online });
        break;
      case 'lobby_return':
        this.lobbies.returnToLobby(p);
        break;
      case 'ping':
        this.sendRaw(c, { t: 'pong', ts: m.ts, serverTime: now });
        break;
      case 'state':
      case 'fire':
      case 'reload':
      case 'interact': {
        const s = this.lobbies.roomOf(p)?.session;
        const sp = s?.players.get(p.id);
        if (!s || !sp) break;
        if (m.t === 'state') s.handleState(sp, m, now);
        else if (m.t === 'fire') s.handleFire(sp, m, now);
        else if (m.t === 'reload') s.handleReload(sp, now);
        else s.handleInteract(sp);
        break;
      }
    }
  }

  closeAll(): void {
    clearInterval(this.heartbeat);
    if (this.lobbyTimer) clearInterval(this.lobbyTimer);
    if (this.lobbyPush) clearTimeout(this.lobbyPush);
    for (const c of this.conns) c.ws.close(4001, 'server shutting down');
    this.wss.close();
  }
}
