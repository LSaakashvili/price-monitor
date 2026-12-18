import { buildSummaries, DAY_MS, dailyBest, movers, priceIndex, volatility } from "../analytics.js";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { alertCounts, historySince, itemHistory, latestOffers, listAlerts, listingCounts, recentRuns, snapshotCount, watchTargets } from "../queries.js";
import { getSettings, type Settings } from "../settings.js";
import type { Meta, Overview, Position, ProductDetail, ProductSummary, StoreHealth, StoreInfo } from "../shared/api.js";
import { stores } from "../stores/index.js";

// Builds the API responses: runs the queries, hands the rows to analytics, and shapes
// the result. Route handlers stay thin and this stays testable without HTTP.

export class Service {
  constructor(
    private readonly db: Database,
    private readonly config: Config,
  ) {}

  settings() {
    return getSettings(this.db, this.config);
  }

  storeInfo(settings: Settings): StoreInfo[] {
    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      engine: s.engine,
      method: s.method,
      homepage: s.homepage(this.config),
      enabled: settings.stores.includes(s.id),
      isHome: s.id === settings.homeStore,
    }));
  }

  async meta(state: { running: number | null; nextRunAt: string | null }): Promise<Meta> {
    const settings = await this.settings();
    const [listings, counts, snapshots, [lastRun]] = await Promise.all([
      latestOffers(this.db),
      alertCounts(this.db, hoursAgo(24)),
      snapshotCount(this.db),
      recentRuns(this.db, { limit: 1, includeSeed: true }),
    ]);
    const categories = [...new Set(listings.map((l) => l.category).filter((c): c is string => Boolean(c)))].sort();
    return {
      stores: this.storeInfo(settings),
      homeStore: settings.homeStore,
      categories,
      ...state,
      lastRunAt: lastRun?.finishedAt ?? lastRun?.startedAt ?? null,
      alerts24h: Object.values(counts).reduce((a, b) => a + b, 0),
      empty: snapshots === 0,
    };
  }

  /** All items with their offers, filtered and sorted. Small enough to send in one go. */
  async products(query: ProductQuery = {}): Promise<ProductSummary[]> {
    const settings = await this.settings();
    const [listings, history, targets] = await Promise.all([latestOffers(this.db), historySince(this.db, daysAgo(31)), watchTargets(this.db)]);
    const all = buildSummaries(listings, history, { homeStore: settings.homeStore, targets });
    return sortProducts(filterProducts(all, query), query.sort ?? "gap");
  }

  async product(key: string): Promise<ProductDetail | undefined> {
    const settings = await this.settings();
    const [listings, points, targets, alerts] = await Promise.all([
      latestOffers(this.db, { groupKey: key }),
      itemHistory(this.db, key),
      watchTargets(this.db),
      listAlerts(this.db, { groupKey: key, limit: 30 }),
    ]);
    if (!listings.length) return undefined;

    const history = points.map((p) => ({ ...p, groupKey: key }));
    const [summary] = buildSummaries(listings, history, { homeStore: settings.homeStore, targets });

    const series = [...new Set(points.map((p) => p.store))].map((store) => ({
      store,
      points: points.filter((p) => p.store === store).map((p) => ({ at: p.at.toISOString(), priceCents: p.priceCents, inStock: p.inStock })),
    }));

    const inStock = points.filter((p) => p.inStock);
    const extreme = (pick: (a: number, b: number) => boolean) =>
      inStock.reduce<(typeof inStock)[number] | undefined>((best, p) => (!best || pick(p.priceCents, best.priceCents) ? p : best), undefined);
    const lowest = extreme((a, b) => a < b);
    const highest = extreme((a, b) => a > b);
    const best30 = dailyBest(history, 30).filter((v): v is number => v !== null);
    const { mean, percent } = volatility(best30);

    return {
      ...summary!,
      series,
      stats: {
        lowest: lowest ? { priceCents: lowest.priceCents, store: lowest.store, at: lowest.at.toISOString() } : null,
        highest: highest ? { priceCents: highest.priceCents, store: highest.store, at: highest.at.toISOString() } : null,
        avg30: mean === null ? null : Math.round(mean),
        volatility: percent,
        trackedSince: points[0]?.at.toISOString() ?? null,
        snapshots: points.length,
      },
      alerts,
    };
  }

  async overview(): Promise<Overview> {
    const settings = await this.settings();
    const now = new Date();
    const [listings, history, targets, latestAlerts, counts, [lastRun], health] = await Promise.all([
      latestOffers(this.db),
      historySince(this.db, daysAgo(91)),
      watchTargets(this.db),
      listAlerts(this.db, { limit: 8 }),
      alertCounts(this.db, hoursAgo(24)),
      recentRuns(this.db, { limit: 1, includeSeed: true }),
      this.health(settings),
    ]);

    const summaries = buildSummaries(listings, history, { homeStore: settings.homeStore, targets, now });
    const comparable = summaries.filter((s) => s.position && s.position !== "only");
    const position = settings.homeStore ? countPositions(summaries) : null;
    const gaps = comparable.map((s) => s.gapPercent!);
    const undercut = comparable.filter((s) => s.gapPercent! > 0);

    // Credit each undercut to the competitor with the lowest in-stock price (offers are cheapest first).
    const undercutBy: Record<string, number> = {};
    for (const item of undercut) {
      const rival = item.offers.find((o) => o.inStock && o.store !== settings.homeStore);
      if (rival) undercutBy[rival.store] = (undercutBy[rival.store] ?? 0) + 1;
    }

    return {
      homeStore: settings.homeStore,
      currency: listings[0]?.currency ?? "GEL",
      kpis: {
        products: summaries.length,
        listings: listings.length,
        stores: new Set(listings.map((l) => l.store)).size,
        cheapestShare: comparable.length ? (position?.cheapest ?? 0) / comparable.length : null,
        avgGap: gaps.length ? Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 10) / 10 : null,
        undercut: undercut.length,
        alerts24h: Object.values(counts).reduce((a, b) => a + b, 0),
      },
      position,
      index: priceIndex(history, 90, now),
      undercut: [...undercut].sort((a, b) => b.gapPercent! - a.gapPercent!).slice(0, 6),
      undercutBy,
      movers: movers(history, listings, 7, now),
      alerts: latestAlerts,
      health,
      lastRun: lastRun ?? null,
    };
  }

  async health(settings?: Settings): Promise<StoreHealth[]> {
    const s = settings ?? (await this.settings());
    const [counts, listings, runs] = await Promise.all([listingCounts(this.db), latestOffers(this.db), recentRuns(this.db, { limit: 40 })]);

    return this.storeInfo(s).map((store) => {
      const own = listings.filter((l) => l.store === store.id);
      const recent = runs
        .filter((r) => r.stores[store.id] && r.status !== "running")
        .slice(0, 20)
        .map((r) => {
          const stats = r.stores[store.id]!;
          return { runId: r.id, at: r.startedAt, ok: !stats.error, products: stats.products, durationMs: stats.durationMs, error: stats.error };
        });
      return {
        store,
        listings: counts.get(store.id) ?? 0,
        inStockShare: own.length ? own.filter((l) => l.inStock).length / own.length : null,
        recent,
        successRate: recent.length ? recent.filter((r) => r.ok).length / recent.length : null,
        avgDurationMs: recent.length ? Math.round(recent.reduce((n, r) => n + r.durationMs, 0) / recent.length) : null,
      };
    });
  }
}

export type ProductQuery = {
  q?: string;
  category?: string;
  store?: string;
  /** undercut: a competitor is cheaper · cheapest: you're cheapest · watched · drops: best price fell this week · unavailable: you're out of stock */
  status?: "undercut" | "cheapest" | "watched" | "drops" | "unavailable";
  sort?: "gap" | "change" | "price" | "spread" | "title";
};

function filterProducts(items: ProductSummary[], { q, category, store, status }: ProductQuery) {
  const needle = q?.trim().toLowerCase();
  return items.filter((p) => {
    if (needle && ![p.title, p.brand ?? "", p.gtin ?? ""].some((s) => s.toLowerCase().includes(needle))) return false;
    if (category && p.category !== category) return false;
    if (store && !p.offers.some((o) => o.store === store)) return false;
    switch (status) {
      case "undercut":
        return (p.gapPercent ?? 0) > 0;
      case "cheapest":
        return p.position === "cheapest";
      case "watched":
        return p.watched;
      case "drops":
        return (p.change7d ?? 0) < 0;
      case "unavailable":
        return Boolean(p.home && !p.home.inStock);
      default:
        return true;
    }
  });
}

function sortProducts(items: ProductSummary[], sort: NonNullable<ProductQuery["sort"]>) {
  const nullsLast = (v: number | null | undefined, dir = 1) => (v == null ? Number.POSITIVE_INFINITY : v * dir);
  const sorters: Record<typeof sort, (a: ProductSummary, b: ProductSummary) => number> = {
    // Worst gaps first: what a pricing manager should look at.
    gap: (a, b) => nullsLast(a.gapPercent, -1) - nullsLast(b.gapPercent, -1),
    change: (a, b) => nullsLast(a.change7d) - nullsLast(b.change7d),
    price: (a, b) => nullsLast(a.best?.priceCents, -1) - nullsLast(b.best?.priceCents, -1),
    spread: (a, b) => nullsLast(a.spreadPercent, -1) - nullsLast(b.spreadPercent, -1),
    title: (a, b) => a.title.localeCompare(b.title),
  };
  return [...items].sort((a, b) => sorters[sort](a, b) || a.title.localeCompare(b.title));
}

function countPositions(items: ProductSummary[]): Record<Position, number> {
  const counts: Record<Position, number> = { cheapest: 0, middle: 0, priciest: 0, only: 0 };
  for (const item of items) if (item.position) counts[item.position] += 1;
  return counts;
}

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
