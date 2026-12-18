import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { type AlertDetail, alertKinds, type LogEntry, type StoreRunStats } from "../shared/api.js";

// Prices are stored as integer cents (minor units) to avoid floating point surprises
// such as 0.1 + 0.2. Convert to a decimal only when displaying.

/**
 * One product on one store (a "listing"). Listings of the same item on different stores
 * share a `groupKey`: the barcode when the store publishes one, otherwise a key of their own.
 */
export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    store: text("store").notNull(),
    externalId: text("external_id").notNull(),
    groupKey: text("group_key").notNull(),
    gtin: text("gtin"),
    title: text("title").notNull(),
    brand: text("brand"),
    category: text("category"),
    url: text("url").notNull(),
    currency: text("currency").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("products_store_external_id").on(t.store, t.externalId), index("products_group_key").on(t.groupKey)],
);

/** What a listing cost at one moment. Each scrape run adds one row per listing found. */
export const priceSnapshots = pgTable(
  "price_snapshots",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    runId: integer("run_id").references(() => scrapeRuns.id, { onDelete: "set null" }),
    priceCents: integer("price_cents").notNull(),
    inStock: boolean("in_stock").notNull(),
    scrapedAt: timestamp("scraped_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("price_snapshots_product_time").on(t.productId, t.scrapedAt), index("price_snapshots_time").on(t.scrapedAt)],
);

export type { StoreRunStats };

export const runTriggers = ["manual", "schedule", "cli", "seed"] as const;
export const runStatuses = ["running", "ok", "partial", "failed"] as const;

/** A record of every run: when, how it went per store, and its log. */
export const scrapeRuns = pgTable(
  "scrape_runs",
  {
    id: serial("id").primaryKey(),
    trigger: text("trigger", { enum: runTriggers }).notNull().default("cli"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status", { enum: runStatuses }).notNull().default("running"),
    stores: jsonb("stores")
      .$type<Record<string, StoreRunStats>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    changes: integer("changes").notNull().default(0),
    alerts: integer("alerts").notNull().default(0),
    log: jsonb("log").$type<LogEntry[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [index("scrape_runs_started").on(t.startedAt)],
);

export { alertKinds };
export type { AlertDetail, AlertKind } from "../shared/api.js";

/** Every alert raised, whether or not it was delivered anywhere. */
export const alerts = pgTable(
  "alerts",
  {
    id: serial("id").primaryKey(),
    runId: integer("run_id").references(() => scrapeRuns.id, { onDelete: "set null" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: alertKinds }).notNull(),
    beforeCents: integer("before_cents").notNull(),
    afterCents: integer("after_cents").notNull(),
    percent: real("percent").notNull(),
    detail: jsonb("detail").$type<AlertDetail>().notNull().default(sql`'{}'::jsonb`),
    /** Where it was sent: "telegram", "console", or null when it was only recorded. */
    delivered: text("delivered"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("alerts_created").on(t.createdAt), index("alerts_product").on(t.productId)],
);

/** Products someone is keeping an eye on, optionally with a target price. */
export const watches = pgTable("watches", {
  groupKey: text("group_key").primaryKey(),
  targetCents: integer("target_cents"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Settings changed from the dashboard. One row per key; env vars give the defaults. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Product = typeof products.$inferSelect;
export type PriceSnapshot = typeof priceSnapshots.$inferSelect;
export type ScrapeRun = typeof scrapeRuns.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type Watch = typeof watches.$inferSelect;
