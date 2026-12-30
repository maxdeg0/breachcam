// Radio transmission queue: one transmission at a time, with priorities and de-duplication.
// Pure logic (no Web Audio) so it can be unit-tested from Node.

/** 0 = ambient chatter, 1 = normal, 2 = must be heard (replaces whatever is playing). */
export type RadioPriority = 0 | 1 | 2;

export interface RadioRequest {
  key: string;
  priority: RadioPriority;
}

export type RadioAction = 'play' | 'replaced' | 'queued' | 'dropped';

/** Default priority per line. Anything not listed is normal. */
export const RADIO_PRIORITY: Record<string, RadioPriority> = {
  locate_hostage: 0,
  clear: 1,
  contact: 1,
  extract: 1,
  secured: 1,
  time: 1,
  urgent: 2,
  complete: 2,
  failed: 2,
  victory: 2,
  defeat: 2,
};

export const RADIO_QUEUE_MAX = 3;

export class RadioQueue {
  current: RadioRequest | null = null;
  private readonly queue: RadioRequest[] = [];

  get pending(): readonly RadioRequest[] {
    return this.queue;
  }

  /**
   * Offer a transmission. Returns what happened:
   * - 'play'      nothing was playing, the caller should start it now;
   * - 'replaced'  the current transmission must be cut and the new one started now;
   * - 'queued'    it will play when the current one ends;
   * - 'dropped'   duplicate, or the queue is full.
   */
  request(key: string, priority: RadioPriority = RADIO_PRIORITY[key] ?? 1): RadioAction {
    const req: RadioRequest = { key, priority };
    const cur = this.current;
    if (!cur) {
      this.current = req;
      return 'play';
    }
    if (cur.key === key || this.queue.some((q) => q.key === key)) return 'dropped';
    if (priority >= 2) {
      // terminal / urgent lines supersede everything
      this.queue.length = 0;
      this.current = req;
      return 'replaced';
    }
    if (cur.priority === 0 && priority > cur.priority) {
      this.current = req;
      return 'replaced';
    }
    if (this.queue.length >= RADIO_QUEUE_MAX) {
      // full: a higher-priority line displaces the lowest queued one
      let low = 0;
      for (let i = 1; i < this.queue.length; i++) if (this.queue[i]!.priority < this.queue[low]!.priority) low = i;
      if (this.queue[low]!.priority >= priority) return 'dropped';
      this.queue.splice(low, 1);
    }
    this.queue.push(req);
    return 'queued';
  }

  /** The current transmission ended: returns the next one to play, if any. */
  next(): RadioRequest | null {
    this.current = this.queue.shift() ?? null;
    return this.current;
  }

  /** Drop everything (match left, back to the lobby). */
  clear(): void {
    this.queue.length = 0;
    this.current = null;
  }
}
