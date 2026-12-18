import { type CatalogItem, catalog } from "./catalog.js";

// How each demo shop prices its products over time.
//
// Prices are a pure function of (shop, product, day), so the shop server and the history
// seeder agree on every price without sharing any state, and restarting never makes a
// price jump. The model is deliberately closer to real retail than random noise:
//   - a shop re-prices each product every week or two, not every day,
//   - sales last a few days and then end,
//   - electronics slowly get cheaper,
//   - items go out of stock for a few days at a time.

export type ShopProfile = {
  id: ShopId;
  /** Where the shop sits against the recommended price on average (0.97 = 3% below). */
  level: number;
  /** How far a regular re-price can move from that level, as a fraction. */
  spread: number;
  /** Days between regular re-prices. */
  repriceEvery: number;
  /** Chance that a 10-day window contains a sale. */
  saleChance: number;
  saleDepth: [min: number, max: number];
  /** Chance that a 14-day window contains a stock-out. */
  stockOutChance: number;
  /** Share of the catalogue the shop carries. */
  coverage: number;
};

export type ShopId = "techzone" | "megamart" | "gadgetly";

export const profiles: Record<ShopId, ShopProfile> = {
  // A mainstream retailer: list prices, regular promotions, carries everything.
  techzone: { id: "techzone", level: 1.0, spread: 0.025, repriceEvery: 14, saleChance: 0.3, saleDepth: [0.06, 0.18], stockOutChance: 0.12, coverage: 1 },
  // A big-box store: a little cheaper every day, rarely runs sales.
  megamart: { id: "megamart", level: 0.975, spread: 0.02, repriceEvery: 10, saleChance: 0.12, saleDepth: [0.04, 0.1], stockOutChance: 0.15, coverage: 0.86 },
  // An online-only shop: pricier list prices, frequent deep flash sales.
  gadgetly: { id: "gadgetly", level: 1.02, spread: 0.04, repriceEvery: 7, saleChance: 0.45, saleDepth: [0.1, 0.26], stockOutChance: 0.22, coverage: 0.75 },
};

export type Offer = {
  price: number;
  /** The pre-sale price, shown crossed out while a sale is on. */
  listPrice: number;
  onSale: boolean;
  inStock: boolean;
};

const DAY_MS = 86_400_000;
/** 1 Sep 2026: the day the catalogue's recommended prices were set. */
const ANCHOR_DAY = 20_697;

/** Whole days since the Unix epoch: the "day" a demo price belongs to. */
export const dayOf = (date: Date, dayMs = DAY_MS) => Math.floor(date.getTime() / dayMs);

/** Does the shop sell this item at all? Stable for the life of the catalogue. */
export function carries(shop: ShopId, item: CatalogItem) {
  return random(hash(shop, item.gtin, "carry")) < profiles[shop].coverage;
}

/** The offer for one item in one shop on one day, or undefined if the shop doesn't sell it. */
export function offerFor(shop: ShopId, item: CatalogItem, day: number): Offer | undefined {
  if (!carries(shop, item)) return undefined;
  const p = profiles[shop];
  const seed = hash(shop, item.gtin);

  // Regular price: re-set every `repriceEvery` days, with each product on its own cycle.
  const phase = Math.floor(random(seed) * p.repriceEvery);
  const period = Math.floor((day + phase) / p.repriceEvery);
  const wobble = (random(seed + period * 7919) - 0.5) * 2 * p.spread;
  // Roughly 6% cheaper per year, measured from a fixed anchor day so prices stay near RRP.
  const ageing = Math.min(1.05, Math.max(0.85, 1 - ((day - ANCHOR_DAY) / 365) * 0.06));
  const listPrice = charm(item.rrp * p.level * (1 + wobble) * ageing);

  // Sales: in each 10-day window, maybe one sale of 3–6 days.
  const window = Math.floor(day / 10);
  const w = seed + window * 104_729;
  let price = listPrice;
  let onSale = false;
  if (random(w) < p.saleChance) {
    const start = Math.floor(random(w + 1) * 5);
    const length = 3 + Math.floor(random(w + 2) * 4);
    const offset = day - window * 10;
    if (offset >= start && offset < start + length) {
      const depth = p.saleDepth[0] + random(w + 3) * (p.saleDepth[1] - p.saleDepth[0]);
      price = charm(listPrice * (1 - depth));
      onSale = price < listPrice;
    }
  }

  // Stock-outs: in each 14-day window, maybe 2–5 days without stock.
  const sw = seed + Math.floor(day / 14) * 15_485_863;
  let inStock = true;
  if (random(sw) < p.stockOutChance) {
    const start = Math.floor(random(sw + 1) * 10);
    const length = 2 + Math.floor(random(sw + 2) * 4);
    const offset = day % 14;
    inStock = offset < start || offset >= start + length;
  }

  return { price, listPrice, onSale, inStock };
}

/** Every offer a shop has on a given day, in catalogue order. */
export function shopOffers(shop: ShopId, day: number) {
  return catalog.flatMap((item) => {
    const offer = offerFor(shop, item, day);
    return offer ? [{ item, offer }] : [];
  });
}

/** Retail-style rounding: 1,234.56 → 1,229 / 1,239 (ends in 9). */
function charm(price: number) {
  if (price < 100) return Math.max(9, Math.round(price) - (Math.round(price) % 10) + 9);
  return Math.round(price / 10) * 10 - 1;
}

/** Small seeded random generator (mulberry32): same seed, same number. */
function random(seed: number) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Turns strings into a stable 32-bit seed (FNV-1a). */
function hash(...parts: string[]) {
  let h = 0x811c9dc5;
  for (const ch of parts.join("|")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
