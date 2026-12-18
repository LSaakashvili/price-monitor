import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { type Connection, connect, migrate } from "../src/db/client.js";
import { createLogger } from "../src/log.js";
import { raiseAlerts, saveSnapshots } from "../src/pipeline.js";
import type { Runner } from "../src/server/runner.js";
import { createServer } from "../src/server/app.js";
import { getSettings } from "../src/settings.js";
import type { AlertPage } from "../src/shared/api.js";
import type { ScrapedProduct } from "../src/stores/types.js";

// The HTTP layer on top of a real database: validation, status codes and paging, the way
// the dashboard sees them. Requests go straight to the app, no network involved.

const dataDir = `./data/test-api-${process.pid}-${Date.now()}`;
const config = loadConfig({ DATA_DIR: dataDir, HOME_STORE: "techzone" });
let connection: Connection;
let app: ReturnType<typeof createServer>["app"];
let runner: Runner;

const item = (id: string, priceCents: number): ScrapedProduct => ({
  externalId: id,
  gtin: `gtin-${id}`,
  title: `Product ${id}`,
  url: `https://shop.test/${id}`,
  priceCents,
  currency: "GEL",
  inStock: true,
});

const json = (method: string, body: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

beforeAll(async () => {
  connection = await connect(config);
  await migrate(connection);
  ({ app, runner } = createServer({ db: connection.db, config, log: createLogger("test", []), schedule: false }));

  // Three products at both stores, then MegaMart undercuts all of them: three alerts.
  const db = connection.db;
  await saveSnapshots(db, "techzone", [item("a", 1000), item("b", 2000), item("c", 3000)]);
  await saveSnapshots(db, "megamart", [item("a", 1100), item("b", 2100), item("c", 3100)]);
  const changes = await saveSnapshots(db, "megamart", [item("a", 900), item("b", 1900), item("c", 2900)]);
  await raiseAlerts(db, { changes, settings: await getSettings(db, config) });
}, 60_000);

afterAll(async () => {
  runner?.stop();
  await connection?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("settings", () => {
  it("saves a partial update", async () => {
    const res = await app.request("/api/settings", json("PUT", { alertMinDropPercent: 7 }));
    expect(res.status).toBe(200);
    expect((await res.json()).settings.alertMinDropPercent).toBe(7);
  });

  it.each([
    ["an invalid cron expression", { schedule: "every day" }, "schedule"],
    ["an unknown store", { stores: ["nowhere"] }, "stores"],
    ["a home store that isn't scraped", { stores: ["megamart"] }, "homeStore"],
    ["a value of the wrong type", { alertMinDropPercent: "5" }, "alertMinDropPercent"],
    ["an unknown key", { colour: "red" }, ""],
  ])("rejects %s with a 400 that names the field", async (_, body, path) => {
    const res = await app.request("/api/settings", json("PUT", body));
    expect(res.status).toBe(400);
    expect((await res.json()).issues.map((i: { path: string }) => i.path)).toContain(path);
  });

  it("treats a missing or malformed body as a client error", async () => {
    expect((await app.request("/api/settings", json("PUT", ""))).status).toBe(400);
    expect((await app.request("/api/settings", json("PUT", "{nope"))).status).toBe(400);
  });
});

describe("watches", () => {
  it("watches a known product and refuses an unknown one", async () => {
    expect((await app.request("/api/products/gtin-a/watch", json("PUT", { targetCents: 800 }))).status).toBe(200);
    expect((await app.request("/api/products/gtin-zzz/watch", json("PUT", { targetCents: 800 }))).status).toBe(404);
    expect((await app.request("/api/products/gtin-a/watch", json("PUT", { targetCents: -1 }))).status).toBe(400);
  });
});

describe("runs", () => {
  it("answers 404 for a run id that isn't a number", async () => {
    expect((await app.request("/api/runs/abc")).status).toBe(404);
  });

  it("refuses to start a run for an unknown store", async () => {
    expect((await app.request("/api/runs", json("POST", { stores: ["nowhere"] }))).status).toBe(400);
  });
});

describe("alerts", () => {
  it("pages newest first and reports totals for every kind", async () => {
    const first: AlertPage = await (await app.request("/api/alerts?limit=2")).json();
    expect(first.items).toHaveLength(2);
    expect(first.counts.undercut).toBe(3);
    expect(first.nextBefore).toBe(first.items[1]!.id);

    const second: AlertPage = await (await app.request(`/api/alerts?limit=2&before=${first.nextBefore}`)).json();
    expect(second.items).toHaveLength(1);
    expect(second.nextBefore).toBeNull();
    expect(second.items[0]!.id).toBeLessThan(first.items[1]!.id);
  });

  it("filters by kind on the server", async () => {
    const page: AlertPage = await (await app.request("/api/alerts?kind=price_drop")).json();
    expect(page.items).toEqual([]);
  });
});

describe("live stream", () => {
  it("sends something straight away, so the browser sees the stream as open", async () => {
    const res = await app.request("/api/runs/live");
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toContain(": connected");
    await reader.cancel();
  });
});
