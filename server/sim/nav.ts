import { segmentBlocked } from '../../shared/collision.js';
import type { MapDef, NavNode } from '../../shared/map.js';

/** Waypoint graph helpers: nearest-node lookup and A* path finding. */
export class Nav {
  private readonly nodes: NavNode[];
  private readonly index = new Map<number, NavNode>();

  constructor(private readonly map: MapDef) {
    this.nodes = map.nav;
    for (const n of this.nodes) this.index.set(n.id, n);
  }

  node(id: number): NavNode {
    const n = this.index.get(id);
    if (!n) throw new Error(`unknown nav node ${id}`);
    return n;
  }

  /** Nearest node (3D: other floors are penalised), preferring ones with an unobstructed straight line. */
  nearest(x: number, y: number, z: number): number {
    let best = this.nodes[0]!.id;
    let bestScore = Infinity;
    for (const n of this.nodes) {
      const d = Math.hypot(n.x - x, n.z - z) + Math.abs(n.y - y) * 3;
      const clear = !segmentBlocked([x, y + 1.5, z], [n.x, n.y + 1.5, n.z], this.map.colliders);
      const score = d + (clear ? 0 : 1000);
      if (score < bestScore) {
        bestScore = score;
        best = n.id;
      }
    }
    return best;
  }

  /** Node ids from the node nearest (x,y,z) to the node nearest (tx,ty,tz). */
  pathFrom(x: number, y: number, z: number, tx: number, ty: number, tz: number): number[] {
    const start = this.nearest(x, y, z);
    const goal = this.nearest(tx, ty, tz);
    if (start === goal) return [goal];
    const dist = new Map<number, number>([[start, 0]]);
    const prev = new Map<number, number>();
    const open = new Set<number>([start]);
    const done = new Set<number>();
    while (open.size > 0) {
      let cur = -1;
      let curD = Infinity;
      for (const id of open) {
        const d = dist.get(id)!;
        if (d < curD) {
          curD = d;
          cur = id;
        }
      }
      if (cur === goal) break;
      open.delete(cur);
      done.add(cur);
      const node = this.node(cur);
      for (const nb of node.links) {
        if (done.has(nb)) continue;
        const n = this.node(nb);
        const nd = curD + Math.hypot(n.x - node.x, n.z - node.z, (n.y - node.y) * 2);
        if (nd < (dist.get(nb) ?? Infinity)) {
          dist.set(nb, nd);
          prev.set(nb, cur);
          open.add(nb);
        }
      }
    }
    if (!prev.has(goal)) return [start];
    const path: number[] = [];
    for (let id = goal; id !== start; id = prev.get(id)!) path.unshift(id);
    return path;
  }
}
