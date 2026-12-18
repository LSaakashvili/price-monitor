import { describe, expect, it } from "vitest";
import { type AlertContext, evaluateAlerts } from "../src/alerts.js";
import { buildSummaries, dailyBest, type HistoryPoint, type Listing, movers, priceIndex } from "../src/analytics.js";
import { compare } from "../src/changes.js";
import { toCsv } from "../src/csv.js";
import { chunk } from "../src/notify.js";
import type { ProductChange } from "../src/pipeline.js";
import { ProxyPool } from "../src/scraping/proxies.js";

describe("compare", () => {
  const inStock = (priceCents: number) => ({ priceCents, inStock: true });

  it("ignores new products and unchanged prices", () => {
    expect(compare(undefined, inStock(1000))).toBeUndefined();
    expect(compare(inStock(1000), inStock(1000))).toBeUndefined();
  });

  it("reports drops and rises with a rounded percentage", () => {
    expect(compare(inStock(1000), inStock(875))).toMatchObject({ kind: "price_drop", percent: -12.5 });
    expect(compare(inStock(300), inStock(400))).toMatchObject({ kind: "price_rise", percent: 33.3 });
  });

  it("prefers stock changes over price changes", () => {
    expect(compare({ priceCents: 1000, inStock: false }, inStock(900))?.kind).toBe("back_in_stock");
    expect(compare(inStock(1000), { priceCents: 900, inStock: false })?.kind).toBe("out_of_stock");
  });
});

describe("evaluateAlerts", () => {
  const change = (store: string, before: number, after: number): ProductChange => {
    const c = compare({ priceCents: before, inStock: true }, { priceCents: after, inStock: true })!;
    return { ...c, productId: 1, groupKey: "tv", store, title: "TV", url: "", currency: "GEL" };
  };
  const ctx = (overrides: Partial<AlertContext> = {}): AlertContext => ({
    settings: { alertMinDropPercent: 5, alertBackInStock: true, alertUndercut: true, homeStore: "home" },
    targets: new Map(),
    homeOffers: new Map([["tv", { priceCents: 1000, inStock: true }]]),
    ...overrides,
  });

  it("raises a drop only above the threshold", () => {
    expect(evaluateAlerts([change("home", 1000, 950)], ctx())[0]?.kind).toBe("price_drop");
    expect(evaluateAlerts([change("home", 1000, 960)], ctx())).toEqual([]);
  });

  it("raises an undercut when a competitor crosses below the home price, once", () => {
    const [alert] = evaluateAlerts([change("rival", 1050, 990)], ctx());
    expect(alert).toMatchObject({ kind: "undercut", detail: { homeStore: "home", homeCents: 1000 } });
    // Already below before: not news.
    expect(evaluateAlerts([change("rival", 980, 979)], ctx())).toEqual([]);
  });

  it("doesn't report the home store as undercutting itself", () => {
    expect(evaluateAlerts([change("home", 1050, 1040)], ctx())).toEqual([]);
  });

  it("prefers a reached target over other reasons", () => {
    const [alert] = evaluateAlerts([change("rival", 1050, 900)], ctx({ targets: new Map([["tv", 950]]) }));
    expect(alert).toMatchObject({ kind: "target_reached", detail: { targetCents: 950 } });
  });

  it("respects switched-off rules", () => {
    const off = ctx({ settings: { alertMinDropPercent: 5, alertBackInStock: false, alertUndercut: false, homeStore: "home" } });
    const back: ProductChange = { ...change("rival", 1000, 990), kind: "back_in_stock", before: { priceCents: 1000, inStock: false } };
    expect(evaluateAlerts([change("rival", 1050, 1040), back], off)).toEqual([]);
  });
});

describe("analytics", () => {
  const now = new Date("2026-12-18T12:00:00Z");
  const day = (n: number) => new Date(Date.UTC(2026, 11, 18 - n, 8));
  const listing = (store: string, priceCents: number, inStock = true): Listing => ({
    listingId: store.charCodeAt(0),
    groupKey: "tv",
    store,
    title: `TV at ${store}`,
    brand: "LG",
    category: "TV",
    gtin: "123",
    url: "",
    currency: "GEL",
    priceCents,
    inStock,
    scrapedAt: day(0),
  });
  const point = (store: string, daysAgo: number, priceCents: number, inStock = true): HistoryPoint => ({ groupKey: "tv", store, priceCents, inStock, at: day(daysAgo) });

  it("ranks the home store and measures the gap to the cheapest rival", () => {
    const [summary] = buildSummaries([listing("home", 1100), listing("a", 1000), listing("b", 1200), listing("c", 900, false)], [], {
      homeStore: "home",
      targets: new Map(),
      now,
    });
    expect(summary).toMatchObject({ position: "middle", gapPercent: 10, spreadPercent: 20, title: "TV at home" });
    expect(summary?.best?.store).toBe("a");
    // Out-of-stock offers go last, even when they're cheapest.
    expect(summary?.offers.map((o) => o.store)).toEqual(["a", "home", "b", "c"]);
  });

  it("carries prices forward to build a daily best price", () => {
    const points = [point("a", 3, 1000), point("b", 2, 900), point("b", 1, 1100, false), point("a", 0, 950)];
    // Day −3 only a; day −2 b is cheaper; day −1 b sold out so a again; today a dropped.
    expect(dailyBest(points, 4, now)).toEqual([1000, 900, 1000, 950]);
  });

  it("indexes each store against the market average", () => {
    const points = [point("a", 0, 900), point("b", 0, 1100)];
    expect(priceIndex(points, 1, now)).toEqual([{ day: "2026-12-18", values: { a: 90, b: 110 } }]);
  });

  it("finds the biggest moves over a period", () => {
    const points = [point("a", 10, 1000), point("a", 2, 800), point("b", 10, 500)];
    const result = movers(points, [listing("a", 800), listing("b", 500)], 7, now);
    expect(result).toEqual([expect.objectContaining({ store: "a", beforeCents: 1000, afterCents: 800, percent: -20 })]);
  });
});

describe("ProxyPool", () => {
  it("rotates through proxies", () => {
    const pool = new ProxyPool(["a", "b", "c"]);
    expect([pool.next(), pool.next(), pool.next(), pool.next()]).toEqual(["a", "b", "c", "a"]);
  });

  it("rests a proxy after repeated failures and brings it back later", () => {
    let now = 0;
    const pool = new ProxyPool(["a", "b"], { maxFailures: 2, restMs: 1000, now: () => now });
    pool.reportFailure("a");
    pool.reportFailure("a");
    expect([pool.next(), pool.next()]).toEqual(["b", "b"]);
    now = 1001;
    expect([pool.next(), pool.next()]).toContain("a");
  });

  it("goes direct when there are no proxies or all are resting", () => {
    expect(new ProxyPool([]).next()).toBeUndefined();
    const pool = new ProxyPool(["a"], { maxFailures: 1, now: () => 0 });
    pool.reportFailure("a");
    expect(pool.next()).toBeUndefined();
  });
});

describe("toCsv", () => {
  it("quotes values that need it and adds a BOM for Excel", () => {
    const csv = toCsv([{ title: 'TV 55", black', price: 12.5 }], [
      { header: "title", value: (r) => r.title },
      { header: "price", value: (r) => r.price },
    ]);
    expect(csv).toBe('\uFEFFtitle,price\r\n"TV 55"", black",12.5\r\n');
  });
});

describe("chunk", () => {
  it("packs lines into messages under the limit without splitting a line", () => {
    expect(chunk(["aaaa", "bbbb", "cccc"], 9)).toEqual(["aaaa\nbbbb", "cccc"]);
  });
});
