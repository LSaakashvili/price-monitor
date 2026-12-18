import { ProxyAgent, type Dispatcher } from "undici";
import type { Logger } from "../log.js";
import { ProxyPool } from "./proxies.js";

// HTTP client for scraping plain HTML pages. On top of fetch it adds what real-world
// scraping needs: a pause between requests to the same site, retries with backoff,
// rotating user agents and proxies, and detection of "you've been blocked" responses.

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:137.0) Gecko/20100101 Firefox/137.0",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
];

// Text that shows up on challenge / captcha pages. A 200 response containing these
// is treated like a block, so we retry through another proxy instead of parsing it.
const BLOCK_MARKERS = [/captcha/i, /are you a robot/i, /access denied/i, /cf-chl/i, /unusual traffic/i];

export class BlockedError extends Error {}

export type HttpClientOptions = {
  log: Logger;
  proxies?: string[];
  /** Minimum gap between two requests to the same host. */
  delayMs?: number;
  retries?: number;
  timeoutMs?: number;
};

export class HttpClient {
  private readonly log: Logger;
  private readonly pool: ProxyPool;
  private readonly agents = new Map<string, Dispatcher>();
  private readonly lastRequestAt = new Map<string, number>();
  private readonly delayMs: number;
  private readonly retries: number;
  private readonly timeoutMs: number;
  /** Running totals for this client, reported per store in each run. */
  readonly stats = { requests: 0, retries: 0, blocked: 0 };

  constructor(options: HttpClientOptions) {
    this.log = options.log;
    this.pool = new ProxyPool(options.proxies ?? []);
    this.delayMs = options.delayMs ?? 1000;
    this.retries = options.retries ?? 3;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  /** Fetches a page and returns its HTML, retrying on network errors, 429, 5xx and block pages. */
  async getHtml(url: string): Promise<string> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.retries; attempt++) {
      const proxy = this.pool.next();
      await this.waitForTurn(url);
      this.stats.requests += 1;

      try {
        const res = await fetch(url, {
          headers: {
            "user-agent": pick(USER_AGENTS),
            accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "accept-language": "en-US,en;q=0.9",
          },
          signal: AbortSignal.timeout(this.timeoutMs),
          redirect: "follow",
          // `dispatcher` is how Node's fetch (undici) is routed through a proxy.
          ...(proxy ? { dispatcher: this.agentFor(proxy) } : {}),
        } as RequestInit);

        if (res.status === 429 || res.status === 403 || res.status >= 500) {
          if (res.status < 500) this.stats.blocked += 1; // 429 and 403 mean "slow down" or "go away"
          // Honour Retry-After when the server tells us how long to back off.
          const retryAfter = Number(res.headers.get("retry-after"));
          throw new RetryableError(`HTTP ${res.status}`, Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);

        const html = await res.text();
        if (BLOCK_MARKERS.some((re) => re.test(html.slice(0, 20_000)))) {
          this.stats.blocked += 1;
          throw new BlockedError("Blocked by an anti-bot page");
        }

        this.pool.reportSuccess(proxy);
        return html;
      } catch (error) {
        lastError = error;
        this.pool.reportFailure(proxy);
        const fatal = error instanceof Error && !(error instanceof RetryableError) && !(error instanceof BlockedError) && /^HTTP 4\d\d/.test(error.message);
        if (fatal || attempt === this.retries) break;

        this.stats.retries += 1;
        const wait = (error instanceof RetryableError && error.waitMs) || backoff(attempt);
        this.log.warn(`Attempt ${attempt + 1} failed for ${url}, retrying in ${Math.round(wait / 1000)}s`, error);
        await sleep(wait);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Request failed: ${url}`);
  }

  /** Closes open proxy connections. */
  async close() {
    await Promise.all([...this.agents.values()].map((a) => a.close()));
    this.agents.clear();
  }

  // Politeness: never hit the same host more often than once per `delayMs`.
  private async waitForTurn(url: string) {
    const host = new URL(url).host;
    const last = this.lastRequestAt.get(host) ?? 0;
    const wait = last + this.delayMs - Date.now();
    this.lastRequestAt.set(host, Math.max(Date.now(), last + this.delayMs));
    if (wait > 0) await sleep(wait);
  }

  private agentFor(proxy: string) {
    let agent = this.agents.get(proxy);
    if (!agent) {
      agent = new ProxyAgent(proxy);
      this.agents.set(proxy, agent);
    }
    return agent;
  }
}

class RetryableError extends Error {
  constructor(
    message: string,
    readonly waitMs?: number,
  ) {
    super(message);
  }
}

/** 1s, 2s, 4s… plus up to 30% random jitter so parallel workers don't retry in lockstep. */
export function backoff(attempt: number, baseMs = 1000) {
  const delay = baseMs * 2 ** attempt;
  return delay + Math.random() * delay * 0.3;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

export { USER_AGENTS };
