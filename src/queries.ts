import { and, asc, count, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import type { HistoryPoint, Listing } from "./analytics.js";
import type { Database } from "./db/client.js";
import { alerts, priceSnapshots, products, type ScrapeRun, scrapeRuns, watches } from "./db/schema.js";
import type { AlertItem, RunDetail, RunSummary } from "./shared/api.js";

// Read-side queries. They return plain rows; analytics.ts does the number crunching.

/** The latest snapshot of every listing (optionally of one store or one item). */
export async function latestOffers(db: Database, filter: { store?: string; groupKey?: string } = {}): Promise<Listing[]> {
  const conditions = [filter.store ? eq(products.store, filter.store) : undefined, filter.groupKey ? eq(products.groupKey, filter.groupKey) : undefined].filter(
    (c) => c !== undefined,
  );

  return db
    .selectDistinctOn([priceSnapshots.productId], {
      listingId: products.id,
      groupKey: products.groupKey,
      store: products.store,
      title: products.title,
      brand: products.brand,
      category: products.category,
      gtin: products.gtin,
      url: products.url,
      currency: products.currency,
      priceCents: priceSnapshots.priceCents,
      inStock: priceSnapshots.inStock,
      scrapedAt: priceSnapshots.scrapedAt,
    })
    .from(priceSnapshots)
    .innerJoin(products, eq(products.id, priceSnapshots.productId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(priceSnapshots.productId, desc(priceSnapshots.scrapedAt), desc(priceSnapshots.id));
}

/**
 * Snapshots since `since`, plus the last one before it for every listing, so that
 * prices can be carried forward from the very start of the window.
 */
export async function historySince(db: Database, since: Date, filter: { groupKey?: string } = {}): Promise<HistoryPoint[]> {
  const group = filter.groupKey ? eq(products.groupKey, filter.groupKey) : undefined;
  const columns = {
    groupKey: products.groupKey,
    store: products.store,
    priceCents: priceSnapshots.priceCents,
    inStock: priceSnapshots.inStock,
    at: priceSnapshots.scrapedAt,
  };

  const [inWindow, before] = await Promise.all([
    db
      .select(columns)
      .from(priceSnapshots)
      .innerJoin(products, eq(products.id, priceSnapshots.productId))
      .where(and(gte(priceSnapshots.scrapedAt, since), group))
      .orderBy(asc(priceSnapshots.scrapedAt)),
    db
      .selectDistinctOn([priceSnapshots.productId], columns)
      .from(priceSnapshots)
      .innerJoin(products, eq(products.id, priceSnapshots.productId))
      .where(and(lt(priceSnapshots.scrapedAt, since), group))
      .orderBy(priceSnapshots.productId, desc(priceSnapshots.scrapedAt)),
  ]);
  return [...before, ...inWindow];
}

/** Every snapshot of one item, oldest first, per listing. */
export async function itemHistory(db: Database, groupKey: string) {
  return db
    .select({ store: products.store, priceCents: priceSnapshots.priceCents, inStock: priceSnapshots.inStock, at: priceSnapshots.scrapedAt })
    .from(priceSnapshots)
    .innerJoin(products, eq(products.id, priceSnapshots.productId))
    .where(eq(products.groupKey, groupKey))
    .orderBy(asc(priceSnapshots.scrapedAt), asc(priceSnapshots.id));
}

export async function watchTargets(db: Database) {
  const rows = await db.select().from(watches);
  return new Map(rows.map((w) => [w.groupKey, w.targetCents]));
}

export async function setWatch(db: Database, groupKey: string, targetCents: number | null) {
  await db.insert(watches).values({ groupKey, targetCents }).onConflictDoUpdate({ target: watches.groupKey, set: { targetCents } });
}

export async function removeWatch(db: Database, groupKey: string) {
  await db.delete(watches).where(eq(watches.groupKey, groupKey));
}

/** Whether any store lists an item with this group key. */
export async function itemExists(db: Database, groupKey: string) {
  const [row] = await db.select({ id: products.id }).from(products).where(eq(products.groupKey, groupKey)).limit(1);
  return row !== undefined;
}

export async function listAlerts(
  db: Database,
  filter: { kind?: AlertItem["kind"]; groupKey?: string; since?: Date; limit?: number; before?: number } = {},
): Promise<AlertItem[]> {
  const rows = await db
    .select({
      id: alerts.id,
      kind: alerts.kind,
      createdAt: alerts.createdAt,
      productKey: products.groupKey,
      title: products.title,
      store: products.store,
      currency: products.currency,
      beforeCents: alerts.beforeCents,
      afterCents: alerts.afterCents,
      percent: alerts.percent,
      detail: alerts.detail,
      delivered: alerts.delivered,
    })
    .from(alerts)
    .innerJoin(products, eq(products.id, alerts.productId))
    .where(
      and(
        filter.kind ? eq(alerts.kind, filter.kind) : undefined,
        filter.groupKey ? eq(products.groupKey, filter.groupKey) : undefined,
        filter.since ? gte(alerts.createdAt, filter.since) : undefined,
        filter.before ? lt(alerts.id, filter.before) : undefined,
      ),
    )
    // Newest first by id, which is also what the `before` cursor pages by.
    .orderBy(desc(alerts.id))
    .limit(filter.limit ?? 50);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/** Alerts per kind, optionally only those raised since a given time. */
export async function alertCounts(db: Database, since?: Date) {
  const rows = await db
    .select({ kind: alerts.kind, n: count() })
    .from(alerts)
    .where(since ? gte(alerts.createdAt, since) : undefined)
    .groupBy(alerts.kind);
  return Object.fromEntries(rows.map((r) => [r.kind, r.n])) as Partial<Record<AlertItem["kind"], number>>;
}

const runColumns = {
  id: scrapeRuns.id,
  trigger: scrapeRuns.trigger,
  status: scrapeRuns.status,
  startedAt: scrapeRuns.startedAt,
  finishedAt: scrapeRuns.finishedAt,
  stores: scrapeRuns.stores,
  changes: scrapeRuns.changes,
  alerts: scrapeRuns.alerts,
};

function toSummary(run: Pick<ScrapeRun, keyof typeof runColumns>): RunSummary {
  return {
    ...run,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    durationMs: run.finishedAt ? run.finishedAt.getTime() - run.startedAt.getTime() : null,
  };
}

/** Recent runs, newest first. Imported history ("seed" runs) is left out unless asked for. */
export async function recentRuns(db: Database, options: { limit?: number; includeSeed?: boolean; before?: number } = {}): Promise<RunSummary[]> {
  const rows = await db
    .select(runColumns)
    .from(scrapeRuns)
    .where(and(options.includeSeed ? undefined : ne(scrapeRuns.trigger, "seed"), options.before ? lt(scrapeRuns.id, options.before) : undefined))
    .orderBy(desc(scrapeRuns.id))
    .limit(options.limit ?? 30);
  return rows.map(toSummary);
}

export async function getRun(db: Database, id: number): Promise<RunDetail | undefined> {
  const [row] = await db.select().from(scrapeRuns).where(eq(scrapeRuns.id, id));
  return row ? { ...toSummary(row), log: row.log } : undefined;
}

/** Marks runs left "running" by a crash or restart as failed, so they don't look stuck. */
export async function closeAbandonedRuns(db: Database) {
  await db
    .update(scrapeRuns)
    .set({ status: "failed", finishedAt: sql`now()` })
    .where(eq(scrapeRuns.status, "running"));
}

export async function listingCounts(db: Database) {
  const rows = await db.select({ store: products.store, n: count() }).from(products).groupBy(products.store);
  return new Map(rows.map((r) => [r.store, r.n]));
}

export async function snapshotCount(db: Database) {
  const [row] = await db.select({ n: count() }).from(priceSnapshots);
  return row?.n ?? 0;
}

/** Every snapshot joined with its listing, oldest first, for a full CSV export. */
export async function fullHistory(db: Database) {
  return db
    .select({
      store: products.store,
      externalId: products.externalId,
      gtin: products.gtin,
      title: products.title,
      url: products.url,
      currency: products.currency,
      priceCents: priceSnapshots.priceCents,
      inStock: priceSnapshots.inStock,
      scrapedAt: priceSnapshots.scrapedAt,
    })
    .from(priceSnapshots)
    .innerJoin(products, eq(products.id, priceSnapshots.productId))
    .orderBy(asc(priceSnapshots.scrapedAt), asc(products.store), asc(products.title));
}
