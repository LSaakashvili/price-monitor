import type { IndexPoint, Mover, Offer, Position, ProductSummary } from "./shared/api.js";

// Turning raw listings and snapshots into what a pricing manager actually wants to see.
// Everything here is pure: plain data in, plain data out, no database.
//
// A note on time: snapshots arrive at irregular moments (one store at 08:00, another
// at 08:03, a failed store not at all). To compare stores "on a day", each store's
// price is carried forward from its latest snapshot until the next one, which is what
// a shopper would have seen on the site at that moment.

export const DAY_MS = 86_400_000;

/** The current state of one listing, as returned by queries.latestOffers. */
export type Listing = {
  listingId: number;
  groupKey: string;
  store: string;
  title: string;
  brand: string | null;
  category: string | null;
  gtin: string | null;
  url: string;
  currency: string;
  priceCents: number;
  inStock: boolean;
  scrapedAt: Date;
};

/** One snapshot, tagged with its listing's group and store. */
export type HistoryPoint = {
  groupKey: string;
  store: string;
  priceCents: number;
  inStock: boolean;
  at: Date;
};

const byPrice = (a: Offer, b: Offer) => Number(b.inStock) - Number(a.inStock) || a.priceCents - b.priceCents;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Groups listings by item and works out who is cheapest, the gap to "you", and trends. */
export function buildSummaries(
  listings: Listing[],
  history: HistoryPoint[],
  options: { homeStore: string | null; targets: Map<string, number | null>; now?: Date },
): ProductSummary[] {
  const now = options.now ?? new Date();
  const byGroup = groupBy(listings, (l) => l.groupKey);
  const historyByGroup = groupBy(history, (h) => h.groupKey);

  return [...byGroup].map(([key, group]) => {
    const offers = group
      .map<Offer>((l) => ({ listingId: l.listingId, store: l.store, priceCents: l.priceCents, inStock: l.inStock, url: l.url, checkedAt: l.scrapedAt.toISOString() }))
      .sort(byPrice);
    const inStock = offers.filter((o) => o.inStock);
    const best = inStock[0] ?? null;
    const home = offers.find((o) => o.store === options.homeStore) ?? null;
    // Name the item the way the home store does, falling back to the first store.
    const named = group.find((l) => l.store === options.homeStore) ?? group[0]!;

    const trend = dailyBest(historyByGroup.get(key) ?? [], 30, now);
    const weekAgo = trend.at(-8);
    const today = trend.at(-1);

    return {
      key,
      title: named.title,
      brand: group.find((l) => l.brand)?.brand ?? null,
      category: group.find((l) => l.category)?.category ?? null,
      gtin: group.find((l) => l.gtin)?.gtin ?? null,
      currency: named.currency,
      offers,
      best,
      home,
      ...comparison(home, inStock),
      spreadPercent: inStock.length > 1 ? round1(((inStock.at(-1)!.priceCents - best!.priceCents) / best!.priceCents) * 100) : null,
      change7d: weekAgo != null && today != null ? round1(((today - weekAgo) / weekAgo) * 100) : null,
      trend,
      watched: options.targets.has(key),
      targetCents: options.targets.get(key) ?? null,
    };
  });
}

/** Where the home store stands against in-stock competitors for one item. */
function comparison(home: Offer | null, inStock: Offer[]): { gapPercent: number | null; position: Position | null } {
  if (!home?.inStock) return { gapPercent: null, position: null };
  const rivals = inStock.filter((o) => o.store !== home.store);
  if (!rivals.length) return { gapPercent: null, position: "only" };

  const cheapestRival = rivals[0]!.priceCents;
  const dearestRival = rivals.at(-1)!.priceCents;
  const gapPercent = round1(((home.priceCents - cheapestRival) / cheapestRival) * 100);
  // Ties count in the home store's favour: matching the cheapest price is being cheapest.
  const position: Position = home.priceCents <= cheapestRival ? "cheapest" : home.priceCents >= dearestRival ? "priciest" : "middle";
  return { gapPercent, position };
}

/**
 * The cheapest in-stock price across stores at the end of each of the last `days` days,
 * oldest first. Null for days when no store had it in stock (or before tracking began).
 */
export function dailyBest(points: HistoryPoint[], days: number, now = new Date()): (number | null)[] {
  const timelines = timelinesByStore(points);
  const result: (number | null)[] = [];
  for (const end of dayEnds(days, now)) {
    let best: number | null = null;
    for (const timeline of timelines.values()) {
      const state = stateAt(timeline, end);
      if (state?.inStock && (best === null || state.priceCents < best)) best = state.priceCents;
    }
    result.push(best);
  }
  return result;
}

/**
 * Each store's price level per day: 100 means "priced like the market average" for the
 * products it shares with at least one other store; 103 means 3% dearer.
 */
export function priceIndex(points: HistoryPoint[], days: number, now = new Date()): IndexPoint[] {
  const groups = [...groupBy(points, (p) => p.groupKey).values()].map(timelinesByStore).filter((g) => g.size > 1);
  const result: IndexPoint[] = [];

  for (const end of dayEnds(days, now)) {
    const sums = new Map<string, { total: number; count: number }>();
    for (const timelines of groups) {
      const prices = [...timelines].flatMap(([store, t]) => {
        const state = stateAt(t, end);
        return state ? [{ store, price: state.priceCents }] : [];
      });
      if (prices.length < 2) continue;
      const mean = prices.reduce((n, p) => n + p.price, 0) / prices.length;
      for (const { store, price } of prices) {
        const s = sums.get(store) ?? { total: 0, count: 0 };
        s.total += price / mean;
        s.count += 1;
        sums.set(store, s);
      }
    }
    if (sums.size) {
      result.push({
        day: new Date(end - 1).toISOString().slice(0, 10),
        values: Object.fromEntries([...sums].map(([store, s]) => [store, Math.round((s.total / s.count) * 1000) / 10])),
      });
    }
  }
  return result;
}

/** The biggest price moves per listing over the last `days` days. */
export function movers(points: HistoryPoint[], listings: Listing[], days: number, now = new Date(), limit = 8): Mover[] {
  const since = now.getTime() - days * DAY_MS;
  const listingOf = new Map(listings.map((l) => [`${l.groupKey}|${l.store}`, l]));
  const result: Mover[] = [];

  for (const [id, timeline] of groupBy(points, (p) => `${p.groupKey}|${p.store}`)) {
    const listing = listingOf.get(id);
    const before = stateAt(sortByTime(timeline), since);
    if (!listing || !before || before.priceCents === listing.priceCents) continue;
    result.push({
      key: listing.groupKey,
      title: listing.title,
      store: listing.store,
      currency: listing.currency,
      beforeCents: before.priceCents,
      afterCents: listing.priceCents,
      percent: round1(((listing.priceCents - before.priceCents) / before.priceCents) * 100),
    });
  }
  return result.sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent)).slice(0, limit);
}

/** Mean and relative standard deviation (in percent) of a list of prices. */
export function volatility(values: number[]) {
  if (values.length < 2) return { mean: values[0] ?? null, percent: null };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((n, v) => n + (v - mean) ** 2, 0) / values.length;
  return { mean, percent: round1((Math.sqrt(variance) / mean) * 100) };
}

// Helpers

/** Millisecond timestamps for the end of each of the last `days` UTC days, oldest first. */
function dayEnds(days: number, now: Date) {
  const todayEnd = (Math.floor(now.getTime() / DAY_MS) + 1) * DAY_MS;
  return Array.from({ length: days }, (_, i) => Math.min(now.getTime(), todayEnd - (days - 1 - i) * DAY_MS));
}

function timelinesByStore(points: HistoryPoint[]) {
  const map = groupBy(points, (p) => p.store);
  for (const [store, list] of map) map.set(store, sortByTime(list));
  return map;
}

const sortByTime = (points: HistoryPoint[]) => [...points].sort((a, b) => a.at.getTime() - b.at.getTime());

/** The latest point at or before `time` in a time-sorted list (binary search). */
function stateAt(sorted: HistoryPoint[], time: number): HistoryPoint | undefined {
  let lo = 0;
  let hi = sorted.length - 1;
  let found: HistoryPoint | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]!.at.getTime() <= time) {
      found = sorted[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}
