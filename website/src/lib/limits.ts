// Limits for the public checker, kept in memory (one server process):
// how often one visitor may check, how often one site may be checked (so
// kutip.dev never hammers anyone's site), how many checks run at once, and a
// short cache so the same address checked twice in a row is answered at once.

/** A sliding window: at most `max` hits per `ms` for each key. */
export class Window {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly ms: number,
  ) {}

  /** Records a hit and says whether it's allowed; if not, how many seconds until it is. */
  take(key: string, now = Date.now()): { ok: true } | { ok: false; retryAfter: number } {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((this.ms - (now - (recent[0] ?? now))) / 1000)) };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 50_000) this.sweep(now);
    return { ok: true };
  }

  private sweep(now: number) {
    for (const [key, times] of this.hits) if (times.every((t) => now - t >= this.ms)) this.hits.delete(key);
  }
}

/** A small cache with an age limit and a size limit (the oldest goes first). */
export class Cache<T> {
  private entries = new Map<string, { at: number; value: T }>();
  constructor(
    private readonly ms: number,
    private readonly size: number,
  ) {}

  get(key: string, now = Date.now()): { at: number; value: T } | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now - entry.at >= this.ms) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  set(key: string, value: T, now = Date.now()) {
    this.entries.delete(key);
    this.entries.set(key, { at: now, value });
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value as string);
  }
}

export const limits = {
  /** One visitor: 8 checks a minute, 60 an hour. */
  perMinute: new Window(8, 60_000),
  perHour: new Window(60, 3_600_000),
  /** One site being checked: 12 times a minute, whoever asks. */
  perSite: new Window(12, 60_000),
  /** Checks running at once. */
  running: 0,
  maxRunning: 16,
  /** The same address within three minutes gets the same answer. */
  cache: new Cache<unknown>(3 * 60_000, 2000),
};
