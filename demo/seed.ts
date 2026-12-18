import { sql } from "drizzle-orm";
import type { Config } from "../src/config.js";
import type { Database } from "../src/db/client.js";
import { scrapeRuns, type StoreRunStats } from "../src/db/schema.js";
import type { Logger } from "../src/log.js";
import { raiseAlerts, saveSnapshots } from "../src/pipeline.js";
import { setWatch, snapshotCount } from "../src/queries.js";
import { defaultSettings } from "../src/settings.js";
import type { ScrapedProduct } from "../src/stores/types.js";
import { type CatalogItem, catalog, fullName, slug } from "./catalog.js";
import { type ShopId, dayOf, type Offer, shopOffers } from "./pricing.js";

// Fills the database with the demo shops' price history for the last N days, so the
// dashboard has charts, trends and alerts from the first minute instead of after weeks
// of daily scraping.
//
// It writes through the same saveSnapshots / raiseAlerts code as a live run, with the
// same ids and URLs the scrapers produce, so live scrapes continue seamlessly from the
// imported history. Seeded runs are marked "seed" and kept out of run statistics.

const DAY_MS = 86_400_000;
const SHOPS: ShopId[] = ["techzone", "megamart", "gadgetly"];

/** What each shop's scraper would return for an offer (see src/stores/*.ts). */
function asScraped(shop: ShopId, item: CatalogItem, offer: Offer, baseUrl: string): ScrapedProduct {
  const common = { gtin: item.gtin, title: fullName(item), brand: item.brand, category: item.category, currency: "GEL", inStock: offer.inStock };
  const priceCents = Math.round(offer.price * 100);
  switch (shop) {
    case "techzone":
      return { ...common, externalId: item.gtin, url: `${baseUrl}/techzone/item/${item.gtin}`, priceCents };
    case "megamart":
      return { ...common, externalId: `MM-${item.gtin.slice(-6)}`, url: `${baseUrl}/megamart/p/${slug(item)}`, priceCents };
    case "gadgetly":
      return { ...common, externalId: `GDG-${item.gtin.slice(-5)}`, url: `${baseUrl}/gadgetly/p/${slug(item)}`, priceCents };
  }
}

export async function seedDemo(db: Database, config: Config, log: Logger, options: { days: number; reset: boolean }) {
  if ((await snapshotCount(db)) > 0) {
    if (!options.reset) throw new Error("The database already has data. Use \"npm run seed -- --reset\" to replace it with demo history.");
    log.info("Clearing existing data");
    await db.execute(sql`truncate alerts, price_snapshots, scrape_runs, products, watches restart identity cascade`);
  }

  const settings = { ...defaultSettings(config), homeStore: "techzone", stores: SHOPS };
  const today = dayOf(new Date());
  let alertCount = 0;

  // A few watched products with targets, so "target reached" alerts and the watchlist have content.
  for (const index of [0, 4, 9, 22, 27]) {
    const item = catalog[index]!;
    await setWatch(db, item.gtin, Math.round(item.rrp * 0.9) * 100);
  }

  for (let day = today - options.days; day < today; day++) {
    // Scheduled for 08:00 UTC; each shop finishes a few seconds after the last.
    const startedAt = new Date(day * DAY_MS + 8 * 3_600_000 + jitter(day) * 1000);
    const [run] = await db.insert(scrapeRuns).values({ trigger: "seed", startedAt, status: "running" }).returning({ id: scrapeRuns.id });
    const runId = run!.id;

    const stats: Record<string, StoreRunStats> = {};
    const changes = [];
    let elapsed = 0;
    for (const shop of SHOPS) {
      const found = shopOffers(shop, day).map(({ item, offer }) => asScraped(shop, item, offer, config.demoUrl));
      const durationMs = shop === "gadgetly" ? 3200 + jitter(day + 7) * 40 : 900 + jitter(day + 3) * 25;
      elapsed += durationMs;
      changes.push(...(await saveSnapshots(db, shop, found, { runId, at: new Date(startedAt.getTime() + elapsed) })));
      const pages = Math.ceil(found.length / (shop === "techzone" ? 12 : shop === "megamart" ? 15 : 9));
      stats[shop] = { products: found.length, pages, requests: pages, retries: 0, blocked: 0, durationMs };
    }

    const finishedAt = new Date(startedAt.getTime() + elapsed);
    const raised = await raiseAlerts(db, { runId, changes, settings, at: finishedAt });
    alertCount += raised.length;
    await db
      .update(scrapeRuns)
      .set({ status: "ok", finishedAt, stores: stats, changes: changes.length, alerts: raised.length })
      .where(sql`${scrapeRuns.id} = ${runId}`);
  }

  log.info(`Imported ${options.days} days of history for ${SHOPS.length} shops (${alertCount} alerts)`);
}

/** A stable 0–59 offset per day, so seeded runs don't all start on the same second. */
const jitter = (day: number) => (day * 37) % 60;
