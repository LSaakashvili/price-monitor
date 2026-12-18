import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Config } from "../config.js";
import { toCsv } from "../csv.js";
import type { Database } from "../db/client.js";
import { alertKinds } from "../db/schema.js";
import type { Logger } from "../log.js";
import { createNotifier } from "../notify.js";
import { alertCounts, closeAbandonedRuns, fullHistory, getRun, itemExists, listAlerts, recentRuns, removeWatch, setWatch, snapshotCount } from "../queries.js";
import { settingsPatchSchema, updateSettings } from "../settings.js";
import type { AlertPage, Page, SettingsResponse } from "../shared/api.js";
import { storeById } from "../stores/index.js";
import { Runner } from "./runner.js";
import { Service } from "./service.js";

// The HTTP side: a JSON API under /api, a live event stream for runs, CSV export,
// and the built web app (dist/web) for everything else.

// The web build sits in dist/web: two levels up when running from source (src/server),
// one level up when compiled (dist/src/server → dist/web).
const here = dirname(fileURLToPath(import.meta.url));
const webRoot = [resolve(here, "../../dist/web"), resolve(here, "../../web")].find((dir) => existsSync(resolve(dir, "index.html")) && existsSync(resolve(dir, "assets")));

const productQuery = z.object({
  q: z.string().optional(),
  category: z.string().optional(),
  store: z.string().optional(),
  status: z.enum(["undercut", "cheapest", "watched", "drops", "unavailable"]).optional().catch(undefined),
  sort: z.enum(["gap", "change", "price", "spread", "title"]).optional().catch(undefined),
});

const pageQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * Turns "limit + 1" rows into a page: the extra row only tells us there is more,
 * so the client knows whether to offer "load older".
 */
function toPage<T extends { id: number }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  return { items, nextBefore: rows.length > limit ? items[items.length - 1]!.id : null };
}

const watchBody = z.object({ targetCents: z.number().int().positive().nullable() });

const runBody = z.object({
  stores: z.array(z.string().refine((id) => storeById(id) !== undefined, "Unknown store")).optional(),
});

/** The request body as JSON; a missing or malformed body is the client's mistake, not a 500. */
async function readJson(c: Context, { optional = false } = {}): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) {
    if (optional) return {};
    throw new HTTPException(400, { message: "Request body is empty" });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HTTPException(400, { message: "Request body is not valid JSON" });
  }
}

export function createServer({ db, config, log, schedule = true }: { db: Database; config: Config; log: Logger; schedule?: boolean }) {
  const notifier = createNotifier(config, log);
  const runner = new Runner({ db, config, log, notifier });
  const service = new Service(db, config);
  const app = new Hono();

  // A crash or restart mid-run leaves the run "running" forever; tidy that up first.
  const ready = closeAbandonedRuns(db).then(async () => {
    if (schedule) runner.schedule((await service.settings()).schedule);
  });
  app.use("/api/*", async (_, next) => {
    await ready;
    await next();
  });

  app.onError((error, c) => {
    if (error instanceof z.ZodError) return c.json({ error: "Invalid input", issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    log.error(`${c.req.method} ${c.req.path} failed`, error);
    return c.json({ error: "Something went wrong" }, 500);
  });

  const state = () => ({ running: runner.runningId, nextRunAt: runner.nextRuns(1)[0] ?? null });

  app.get("/api/meta", async (c) => c.json(await service.meta(state())));
  app.get("/api/overview", async (c) => c.json(await service.overview()));
  app.get("/api/stores", async (c) => c.json(await service.health()));

  // Products
  app.get("/api/products", async (c) => c.json(await service.products(productQuery.parse(c.req.query()))));

  app.get("/api/products/:key", async (c) => {
    const product = await service.product(c.req.param("key"));
    return product ? c.json(product) : c.json({ error: "Product not found" }, 404);
  });

  app.put("/api/products/:key/watch", async (c) => {
    const key = c.req.param("key");
    const body = watchBody.parse(await readJson(c));
    if (!(await itemExists(db, key))) return c.json({ error: "Product not found" }, 404);
    await setWatch(db, key, body.targetCents);
    return c.json({ ok: true });
  });

  app.delete("/api/products/:key/watch", async (c) => {
    await removeWatch(db, c.req.param("key"));
    return c.json({ ok: true });
  });

  // Alerts
  app.get("/api/alerts", async (c) => {
    const q = pageQuery.extend({ kind: z.enum(alertKinds).optional().catch(undefined) }).parse(c.req.query());
    const [rows, counts] = await Promise.all([listAlerts(db, { ...q, limit: q.limit + 1 }), alertCounts(db)]);
    const page: AlertPage = {
      ...toPage(rows, q.limit),
      counts: Object.fromEntries(alertKinds.map((kind) => [kind, counts[kind] ?? 0])) as AlertPage["counts"],
    };
    return c.json(page);
  });

  // Runs
  app.get("/api/runs", async (c) => {
    const q = pageQuery.extend({ seed: z.literal("1").optional().catch(undefined) }).parse(c.req.query());
    const rows = await recentRuns(db, { limit: q.limit + 1, before: q.before, includeSeed: q.seed === "1" });
    return c.json(toPage(rows, q.limit));
  });

  // Live progress as server-sent events. Must be registered before /api/runs/:id.
  app.get("/api/runs/live", (c) =>
    streamSSE(c, async (stream) => {
      const unsubscribe = runner.subscribe((event) => void stream.writeSSE({ data: JSON.stringify(event) }));
      stream.onAbort(() => {
        unsubscribe();
      });
      // Headers only go out with the first bytes, and the browser reports the stream as open
      // only then; without this it would look disconnected until the first ping or event.
      await stream.write(": connected\n\n");
      // A comment every 20s keeps proxies from closing an idle connection.
      while (!stream.aborted && !stream.closed) {
        await stream.sleep(20_000);
        await stream.write(": ping\n\n");
      }
    }),
  );

  app.get("/api/runs/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const run = Number.isSafeInteger(id) && id > 0 ? await getRun(db, id) : undefined;
    return run ? c.json(run) : c.json({ error: "Run not found" }, 404);
  });

  app.post("/api/runs", async (c) => {
    const body = runBody.parse(await readJson(c, { optional: true }));
    const runId = await runner.start("manual", body.stores);
    return runId === null ? c.json({ error: "A run is already in progress", runId: runner.runningId }, 409) : c.json({ runId }, 202);
  });

  // Settings
  const settingsResponse = async (): Promise<SettingsResponse> => {
    const settings = await service.settings();
    return { settings, telegram: Boolean(config.telegram), proxies: config.proxies.length, nextRuns: runner.nextRuns(5), stores: service.storeInfo(settings) };
  };

  app.get("/api/settings", async (c) => c.json(await settingsResponse()));

  app.put("/api/settings", async (c) => {
    const patch = settingsPatchSchema.parse(await readJson(c));
    const saved = await updateSettings(db, config, patch);
    if (patch.schedule && schedule) runner.schedule(saved.schedule);
    return c.json(await settingsResponse());
  });

  app.post("/api/settings/test-notification", async (c) => {
    try {
      return c.json({ channel: await notifier.test() });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 502);
    }
  });

  // Demo history. Only into an empty database, and from here rather than the CLI because the
  // embedded database can't be opened by a second process while the server runs.
  let importing = false;
  app.post("/api/demo/history", async (c) => {
    if (importing || runner.runningId !== null) return c.json({ error: "Busy: a run or an import is in progress" }, 409);
    if ((await snapshotCount(db)) > 0) return c.json({ error: "The database already has prices; demo history only goes into an empty one" }, 409);
    importing = true;
    try {
      const { seedDemo } = await import("../../demo/seed.js");
      await seedDemo(db, config, log, { days: 90, reset: false });
      return c.json({ ok: true });
    } finally {
      importing = false;
    }
  });

  // Export
  app.get("/api/export.csv", async (c) => {
    const rows = await fullHistory(db);
    const csv = toCsv(rows, [
      { header: "scraped_at", value: (r) => r.scrapedAt },
      { header: "store", value: (r) => r.store },
      { header: "product_id", value: (r) => r.externalId },
      { header: "gtin", value: (r) => r.gtin ?? "" },
      { header: "title", value: (r) => r.title },
      { header: "price", value: (r) => (r.priceCents / 100).toFixed(2) },
      { header: "currency", value: (r) => r.currency },
      { header: "in_stock", value: (r) => r.inStock },
      { header: "url", value: (r) => r.url },
    ]);
    c.header("content-type", "text/csv; charset=utf-8");
    c.header("content-disposition", `attachment; filename="price-history-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body(csv);
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  // Web app
  if (webRoot) {
    app.use("/*", serveStatic({ root: webRoot }));
    // Client-side routes (/products/…, /runs/…) all load the same page. Read on each request
    // (it's tiny) so a rebuild is picked up without restarting the server.
    app.get("*", (c) => c.html(readFileSync(resolve(webRoot, "index.html"), "utf8")));
  } else {
    app.get("/", (c) => c.text("The web app isn't built yet. Run `npm run build`, or use `npm run dev` during development.", 503));
  }

  return { app, runner };
}
