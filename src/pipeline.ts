import { desc, eq, inArray, sql } from "drizzle-orm";
import { type AlertDraft, evaluateAlerts } from "./alerts.js";
import { type Change, compare } from "./changes.js";
import type { Config } from "./config.js";
import type { Database } from "./db/client.js";
import { alerts, priceSnapshots, products, type ScrapeRun, scrapeRuns, type StoreRunStats, watches } from "./db/schema.js";
import type { LogEntry, Logger } from "./log.js";
import type { Notifier } from "./notify.js";
import { latestOffers } from "./queries.js";
import { BrowserPool } from "./scraping/browser.js";
import { HttpClient } from "./scraping/http.js";
import { getSettings, type Settings } from "./settings.js";
import type { LiveEvent } from "./shared/api.js";
import type { ScrapedProduct, Store } from "./stores/types.js";

// One scrape run: visit the stores (in parallel), save what was found, work out what
// changed, raise alerts for the changes that matter and send them. A store that fails
// is logged and skipped; it never stops the others. Every step is reported through
// `onEvent`, which is how the dashboard shows a run live.

export type ProductChange = Change & {
  productId: number;
  groupKey: string;
  store: string;
  title: string;
  url: string;
  currency: string;
};

/** Progress of a run, as streamed to the dashboard. */
export type RunEvent = LiveEvent;

export type RunResult = {
  runId: number;
  status: "ok" | "partial" | "failed";
  stats: Record<string, StoreRunStats>;
  changes: ProductChange[];
  alerts: AlertDraft[];
};

export type RunDeps = {
  db: Database;
  config: Config;
  log: Logger;
  notifier?: Notifier;
  onEvent?: (event: RunEvent) => void;
};

export type RunOptions = {
  maxPages?: number;
  trigger?: ScrapeRun["trigger"];
};

// A runaway store shouldn't be able to fill the database with log lines.
const MAX_LOG_ENTRIES = 1000;

export async function runScrape(deps: RunDeps, stores: Store[], options: RunOptions = {}): Promise<RunResult> {
  const { db, config } = deps;
  const emit = deps.onEvent ?? (() => {});
  const settings = await getSettings(db, config);

  const [run] = await db
    .insert(scrapeRuns)
    .values({ trigger: options.trigger ?? "cli" })
    .returning({ id: scrapeRuns.id, startedAt: scrapeRuns.startedAt });
  const runId = run!.id;
  emit({ type: "run:start", runId, trigger: options.trigger ?? "cli", stores: stores.map((s) => s.id), at: run!.startedAt.toISOString() });

  const entries: LogEntry[] = [];
  const log = deps.log.withSink((entry) => {
    if (entries.length < MAX_LOG_ENTRIES) entries.push(entry);
    emit({ type: "log", runId, entry });
  });
  log.info(`Run #${runId} started: ${stores.map((s) => s.name).join(", ")}`);

  const browser = new BrowserPool({ log: log.child("browser"), channel: config.browserChannel, proxies: config.proxies });
  const stats: Record<string, StoreRunStats> = {};
  const changes: ProductChange[] = [];

  try {
    await Promise.all(
      stores.map(async (store) => {
        const storeLog = log.child(store.id);
        // One HTTP client per store: request pacing and statistics are per site.
        const http = new HttpClient({ log: storeLog, proxies: config.proxies, delayMs: config.requestDelayMs });
        const started = Date.now();
        let pages = 0;
        try {
          const found = await store.scrape({
            http,
            // Count the browser's requests into the same per-store statistics.
            browser: { withPage: (work) => browser.withPage(work, http.stats) },
            log: storeLog,
            config,
            maxPages: options.maxPages ?? 50,
            progress: (p) => {
              pages = p.pages;
              emit({ type: "store:progress", runId, store: store.id, ...p });
            },
          });
          if (!found.length) throw new Error("No products found; the page layout may have changed");

          const storeChanges = await saveSnapshots(db, store.id, found, { runId });
          changes.push(...storeChanges);
          stats[store.id] = { products: found.length, pages, ...http.stats, durationMs: Date.now() - started };
          storeLog.info(`Done: ${found.length} products, ${storeChanges.length} changed`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          stats[store.id] = { products: 0, pages, ...http.stats, durationMs: Date.now() - started, error: message };
          storeLog.error("Failed", message);
        } finally {
          await http.close();
          emit({ type: "store:done", runId, store: store.id, stats: stats[store.id]! });
        }
      }),
    );
  } finally {
    await browser.close().catch(() => {});
  }

  const raised = await raiseAlerts(db, { runId, changes, settings, notifier: deps.notifier, log });

  const failed = Object.values(stats).filter((s) => s.error).length;
  const status = failed === 0 ? "ok" : failed === stores.length ? "failed" : "partial";
  log.info(`Run #${runId} ${status}: ${changes.length} changes, ${raised.length} alerts`);

  const [finished] = await db
    .update(scrapeRuns)
    .set({ finishedAt: new Date(), status, stores: stats, changes: changes.length, alerts: raised.length, log: entries })
    .where(eq(scrapeRuns.id, runId))
    .returning({ finishedAt: scrapeRuns.finishedAt });
  emit({ type: "run:done", runId, status, changes: changes.length, alerts: raised.length, at: finished!.finishedAt!.toISOString() });

  return { runId, status, stats, changes, alerts: raised };
}

/** How listings of the same item on different stores are tied together. */
export const groupKeyOf = (store: string, p: Pick<ScrapedProduct, "gtin" | "externalId">) => p.gtin || `${store}:${p.externalId}`;

/**
 * Upserts the products, stores one snapshot each, and returns what changed since the
 * previous snapshot. Runs in a transaction so a crash never leaves half a store saved.
 * `at` backdates the snapshots, which is only useful when importing history.
 */
export async function saveSnapshots(
  db: Database,
  store: string,
  found: ScrapedProduct[],
  options: { runId?: number; at?: Date } = {},
): Promise<ProductChange[]> {
  // The same product can appear twice on paginated lists that shift during a scrape.
  const unique = [...new Map(found.map((p) => [p.externalId, p])).values()];
  const at = options.at ?? new Date();

  return db.transaction(async (tx) => {
    const saved = await tx
      .insert(products)
      .values(
        unique.map((p) => ({
          store,
          externalId: p.externalId,
          groupKey: groupKeyOf(store, p),
          gtin: p.gtin ?? null,
          title: p.title,
          brand: p.brand ?? null,
          category: p.category ?? null,
          url: p.url,
          currency: p.currency,
          firstSeenAt: at,
          lastSeenAt: at,
        })),
      )
      .onConflictDoUpdate({
        target: [products.store, products.externalId],
        set: {
          groupKey: sql`excluded.group_key`,
          gtin: sql`excluded.gtin`,
          title: sql`excluded.title`,
          brand: sql`coalesce(excluded.brand, ${products.brand})`,
          category: sql`coalesce(excluded.category, ${products.category})`,
          url: sql`excluded.url`,
          currency: sql`excluded.currency`,
          lastSeenAt: sql`excluded.last_seen_at`,
        },
      })
      .returning({ id: products.id, externalId: products.externalId, groupKey: products.groupKey });

    const rowOf = new Map(saved.map((row) => [row.externalId, row]));
    const ids = saved.map((row) => row.id);

    // Latest earlier snapshot per product, in one query (PostgreSQL's DISTINCT ON).
    const previous = await tx
      .selectDistinctOn([priceSnapshots.productId], {
        productId: priceSnapshots.productId,
        priceCents: priceSnapshots.priceCents,
        inStock: priceSnapshots.inStock,
      })
      .from(priceSnapshots)
      .where(inArray(priceSnapshots.productId, ids))
      .orderBy(priceSnapshots.productId, desc(priceSnapshots.scrapedAt), desc(priceSnapshots.id));
    const previousOf = new Map(previous.map((row) => [row.productId, row]));

    await tx.insert(priceSnapshots).values(
      unique.map((p) => ({ productId: rowOf.get(p.externalId)!.id, runId: options.runId, priceCents: p.priceCents, inStock: p.inStock, scrapedAt: at })),
    );

    const changes: ProductChange[] = [];
    for (const p of unique) {
      const row = rowOf.get(p.externalId)!;
      const change = compare(previousOf.get(row.id), { priceCents: p.priceCents, inStock: p.inStock });
      if (change) changes.push({ ...change, productId: row.id, groupKey: row.groupKey, store, title: p.title, url: p.url, currency: p.currency });
    }
    return changes;
  });
}

/**
 * Applies the alert rules to a run's changes, records the alerts, and sends them if a
 * notifier is given. A failed notification is logged; the alerts stay recorded.
 */
export async function raiseAlerts(
  db: Database,
  input: { runId?: number; changes: ProductChange[]; settings: Settings; notifier?: Notifier; log?: Logger; at?: Date },
): Promise<AlertDraft[]> {
  if (!input.changes.length) return [];
  const { settings } = input;

  const [watchRows, homeRows] = await Promise.all([
    db.select().from(watches),
    settings.homeStore ? latestOffers(db, { store: settings.homeStore }) : Promise.resolve([]),
  ]);
  const drafts = evaluateAlerts(input.changes, {
    settings,
    targets: new Map(watchRows.map((w) => [w.groupKey, w.targetCents])),
    homeOffers: new Map(homeRows.map((o) => [o.groupKey, o])),
  });
  if (!drafts.length) return drafts;

  let delivered: string | null = null;
  if (input.notifier) {
    try {
      delivered = await input.notifier.notify(drafts);
    } catch (error) {
      input.log?.error("Could not send alerts", error);
    }
  }

  await db.insert(alerts).values(
    drafts.map((d) => ({
      runId: input.runId,
      productId: d.productId,
      kind: d.kind,
      beforeCents: d.beforeCents,
      afterCents: d.afterCents,
      percent: d.percent,
      detail: d.detail,
      delivered,
      createdAt: input.at ?? new Date(),
    })),
  );
  return drafts;
}
