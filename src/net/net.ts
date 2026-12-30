// WebSocket client (typed, auto-reconnecting) and the snapshot interpolation buffers.
import { lerp, lerpAngle } from '../../shared/math';
import { ES, HS, PS, type ClientMsg, type ServerMsg } from '../../shared/protocol';

type Handler<T extends ServerMsg['t']> = (msg: Extract<ServerMsg, { t: T }>) => void;

export class NetClient {
  ws: WebSocket | null = null;
  pid = 0;
  username = '';
  connected = false;
  rtt = 0;
  /** serverTime - Date.now(), from the best (lowest RTT) ping. */
  serverOffset = 0;
  onStatus: (status: 'connecting' | 'online' | 'offline') => void = () => {};
  private readonly handlers = new Map<string, Set<(m: ServerMsg) => void>>();
  private retry = 0;
  private stopped = false;
  private bestRtt = Infinity;
  private pingTimer: number | null = null;

  constructor(private readonly url: string) {}

  on<T extends ServerMsg['t']>(type: T, fn: Handler<T>): void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as (m: ServerMsg) => void);
  }

  connect(username: string): void {
    this.username = username;
    this.stopped = false;
    this.open();
  }

  private open(): void {
    this.onStatus('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.retry = 0;
      this.bestRtt = Infinity;
      this.send({ t: 'hello', username: this.username });
      this.pingTimer = window.setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000);
    };
    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      if (msg.t === 'welcome') {
        this.pid = msg.pid;
        this.username = msg.username;
        this.onStatus('online');
      } else if (msg.t === 'pong') {
        this.rtt = performance.now() - msg.ts;
        if (this.rtt < this.bestRtt) {
          this.bestRtt = this.rtt;
          this.serverOffset = msg.serverTime - (Date.now() - this.rtt / 2);
        }
      }
      this.handlers.get(msg.t)?.forEach((fn) => fn(msg));
    };
    ws.onclose = () => {
      this.connected = false;
      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.onStatus('offline');
      if (!this.stopped) {
        const delay = Math.min(10000, 1000 * 2 ** this.retry++);
        window.setTimeout(() => {
          if (!this.stopped) this.open();
        }, delay);
      }
    };
    ws.onerror = () => ws.close();
  }

  send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.stopped = true;
    this.ws?.close();
  }
}

export interface Sample {
  ts: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  a: number; // players: flags | enemies: state
  b: number; // hp
}

class Track {
  readonly samples: Sample[] = [];
  push(s: Sample): void {
    this.samples.push(s);
    if (this.samples.length > 14) this.samples.shift();
  }
}

export class RemoteWorld {
  readonly players = new Map<number, Track>();
  readonly enemies = new Map<number, Track>();
  readonly me = { hp: 100, ammo: 30, reserve: 90, reload: 0 };
  hostage = { state: 0, progress: 0, by: -1 };
  snapsPerSec = 0;
  private lastSnapAt = 0;
  private snapCount = 0;

  clear(): void {
    this.players.clear();
    this.enemies.clear();
  }

  ingest(m: Extract<ServerMsg, { t: 'snapshot' }>): void {
    const seenP = new Set<number>();
    for (const r of m.ps) {
      const id = r[PS.ID]!;
      seenP.add(id);
      let t = this.players.get(id);
      if (!t) this.players.set(id, (t = new Track()));
      t.push({ ts: m.ts, x: r[PS.X]!, y: r[PS.Y]!, z: r[PS.Z]!, yaw: r[PS.YAW]!, pitch: r[PS.PITCH]!, a: r[PS.FLAGS]!, b: r[PS.HP]! });
    }
    const seenE = new Set<number>();
    for (const r of m.es) {
      const id = r[ES.ID]!;
      seenE.add(id);
      let t = this.enemies.get(id);
      if (!t) this.enemies.set(id, (t = new Track()));
      t.push({ ts: m.ts, x: r[ES.X]!, y: 0, z: r[ES.Z]!, yaw: r[ES.YAW]!, pitch: 0, a: r[ES.STATE]!, b: r[ES.HP]! });
    }
    for (const id of this.players.keys()) if (!seenP.has(id)) this.players.delete(id);
    for (const id of this.enemies.keys()) if (!seenE.has(id)) this.enemies.delete(id);
    this.me.hp = m.me.hp;
    this.me.ammo = m.me.ammo;
    this.me.reserve = m.me.reserve;
    this.me.reload = m.me.reload;
    this.hostage = { state: m.h[HS.STATE]!, progress: m.h[HS.PROGRESS]!, by: m.h[HS.BY]! };
    const now = performance.now();
    this.snapCount++;
    if (now - this.lastSnapAt >= 1000) {
      this.snapsPerSec = Math.round((this.snapCount * 1000) / (now - this.lastSnapAt));
      this.lastSnapAt = now;
      this.snapCount = 0;
    }
  }

  /** Interpolated state at render time `ts` (server clock), or null when unknown. */
  sample(track: Track | undefined, ts: number, out: Sample): boolean {
    const s = track?.samples;
    if (!s || s.length === 0) return false;
    let i = s.length - 1;
    while (i > 0 && s[i - 1]!.ts <= ts) i--;
    const b = s[i]!;
    const a = i > 0 ? s[i - 1]! : b;
    if (a === b || ts >= b.ts) {
      out.ts = b.ts;
      out.x = b.x;
      out.y = b.y;
      out.z = b.z;
      out.yaw = b.yaw;
      out.pitch = b.pitch;
      out.a = b.a;
      out.b = b.b;
      return true;
    }
    const k = (ts - a.ts) / Math.max(1, b.ts - a.ts);
    out.ts = ts;
    out.x = lerp(a.x, b.x, k);
    out.y = lerp(a.y, b.y, k);
    out.z = lerp(a.z, b.z, k);
    out.yaw = lerpAngle(a.yaw, b.yaw, k);
    out.pitch = lerp(a.pitch, b.pitch, k);
    out.a = b.a;
    out.b = b.b;
    return true;
  }
}
