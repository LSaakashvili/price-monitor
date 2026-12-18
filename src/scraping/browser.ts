import type { Browser, BrowserContext, Page } from "playwright";
import type { Logger } from "../log.js";
import { pick, USER_AGENTS } from "./http.js";
import { ProxyPool } from "./proxies.js";

// Headless browser for stores that build their product lists with JavaScript.
// The browser starts only when a store actually needs it, and each store gets a fresh
// context (cookies, user agent, proxy) so runs don't leak state into each other.

export type BrowserOptions = {
  log: Logger;
  /** "msedge" / "chrome" to drive an installed browser instead of Playwright's Chromium. */
  channel?: string;
  proxies?: string[];
  headless?: boolean;
};

export class BrowserPool {
  private browser: Promise<Browser> | undefined;
  private readonly pool: ProxyPool;

  constructor(private readonly options: BrowserOptions) {
    this.pool = new ProxyPool(options.proxies ?? []);
  }

  /**
   * Runs `work` with a new page and always cleans up afterwards. Page loads and API calls
   * the page makes are counted into `stats` when given.
   */
  async withPage<T>(work: (page: Page) => Promise<T>, stats?: { requests: number }): Promise<T> {
    const context = await this.newContext();
    try {
      const page = await context.newPage();
      if (stats) {
        page.on("request", (request) => {
          if (["document", "xhr", "fetch"].includes(request.resourceType())) stats.requests += 1;
        });
      }
      return await work(page);
    } finally {
      await context.close();
    }
  }

  async close() {
    if (!this.browser) return;
    const browser = await this.browser;
    this.browser = undefined;
    await browser.close();
  }

  private async newContext(): Promise<BrowserContext> {
    const browser = await this.launch();
    const proxy = this.pool.next();
    const context = await browser.newContext({
      userAgent: pick(USER_AGENTS),
      viewport: { width: 1366 + Math.floor(Math.random() * 200), height: 900 },
      locale: "en-US",
      ...(proxy ? { proxy: toPlaywrightProxy(proxy) } : {}),
    });
    // Product data is text: skip images, fonts and media to make pages load faster.
    await context.route("**/*", (route) => {
      const type = route.request().resourceType();
      return type === "image" || type === "font" || type === "media" ? route.abort() : route.continue();
    });
    return context;
  }

  private launch() {
    this.browser ??= (async () => {
      const { chromium } = await import("playwright");
      this.options.log.debug(`Starting browser${this.options.channel ? ` (${this.options.channel})` : ""}`);
      return chromium.launch({ channel: this.options.channel, headless: this.options.headless ?? true });
    })();
    return this.browser;
  }
}

// Playwright wants credentials separately from the proxy address.
function toPlaywrightProxy(url: string) {
  const u = new URL(url);
  return {
    server: `${u.protocol}//${u.host}`,
    ...(u.username ? { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } : {}),
  };
}
