// Round-robin proxy rotation with simple health tracking.
// A proxy that fails several times in a row is benched for a while instead of being
// retried forever; if every proxy is benched we go direct rather than stop scraping.

type Entry = {
  url: string;
  failures: number;
  restingUntil: number;
};

export type ProxyPoolOptions = {
  /** Consecutive failures before a proxy is rested. */
  maxFailures?: number;
  /** How long a rested proxy sits out, in ms. */
  restMs?: number;
  now?: () => number;
};

export class ProxyPool {
  private readonly entries: Entry[];
  private cursor = 0;
  private readonly maxFailures: number;
  private readonly restMs: number;
  private readonly now: () => number;

  constructor(urls: string[], options: ProxyPoolOptions = {}) {
    this.entries = urls.map((url) => ({ url, failures: 0, restingUntil: 0 }));
    this.maxFailures = options.maxFailures ?? 3;
    this.restMs = options.restMs ?? 10 * 60_000;
    this.now = options.now ?? Date.now;
  }

  get size() {
    return this.entries.length;
  }

  /** The next usable proxy, or undefined to connect directly. */
  next(): string | undefined {
    const now = this.now();
    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[(this.cursor + i) % this.entries.length]!;
      if (entry.restingUntil <= now) {
        this.cursor = (this.cursor + i + 1) % this.entries.length;
        return entry.url;
      }
    }
    return undefined;
  }

  reportSuccess(url: string | undefined) {
    const entry = this.find(url);
    if (entry) entry.failures = 0;
  }

  reportFailure(url: string | undefined) {
    const entry = this.find(url);
    if (!entry) return;
    entry.failures += 1;
    if (entry.failures >= this.maxFailures) {
      entry.restingUntil = this.now() + this.restMs;
      entry.failures = 0;
    }
  }

  private find(url: string | undefined) {
    return url ? this.entries.find((e) => e.url === url) : undefined;
  }
}
