import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { type Connection, connect, migrate } from "../src/db/client.js";
import { raiseAlerts, saveSnapshots } from "../src/pipeline.js";
import { listAlerts, setWatch } from "../src/queries.js";
import { Service } from "../src/server/service.js";
import { getSettings, updateSettings } from "../src/settings.js";
import type { ScrapedProduct } from "../src/stores/types.js";

// Runs against a real (embedded) PostgreSQL in a temporary folder, so the SQL
// (upserts, DISTINCT ON, transactions) is tested exactly as it runs in production.

const dataDir = `./data/test-${process.pid}-${Date.now()}`;
const config = loadConfig({ DATA_DIR: dataDir, HOME_STORE: "techzone" });
let connection: Connection;

beforeAll(async () => {
  connection = await connect(config);
  await migrate(connection);
}, 60_000);

afterAll(async () => {
  await connection?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const item = (id: string, priceCents: number, inStock = true): ScrapedProduct => ({
  externalId: id,
  gtin: `gtin-${id}`,
  title: `Product ${id}`,
  url: `https://shop.test/${id}`,
  priceCents,
  currency: "GEL",
  inStock,
});

describe("saving and comparing", () => {
  it("stores new listings without reporting changes", async () => {
    const db = connection.db;
    expect(await saveSnapshots(db, "techzone", [item("a", 1000), item("b", 2000), item("c", 500, false)])).toEqual([]);
    expect(await saveSnapshots(db, "megamart", [item("a", 1050), item("b", 1900)])).toEqual([]);
  });

  it("reports what changed since the previous snapshot, tagged with the item's group", async () => {
    const changes = await saveSnapshots(connection.db, "techzone", [item("a", 900), item("b", 2000), item("c", 500, true)]);
    expect(changes.map((c) => [c.groupKey, c.kind, c.percent])).toEqual([
      ["gtin-a", "price_drop", -10],
      ["gtin-c", "back_in_stock", 0],
    ]);
  });

  it("collapses duplicates found in a single run", async () => {
    expect(await saveSnapshots(connection.db, "techzone", [item("a", 800), item("a", 800)])).toHaveLength(1);
  });

  it("raises and records alerts: an undercut and a reached target", async () => {
    const db = connection.db;
    await setWatch(db, "gtin-b", 1850);
    const settings = await getSettings(db, config);
    // MegaMart drops "a" below TechZone's 800, and "b" to the watched target.
    const changes = await saveSnapshots(db, "megamart", [item("a", 790), item("b", 1800)]);
    const raised = await raiseAlerts(db, { changes, settings });

    expect(raised.map((a) => [a.change.groupKey, a.kind])).toEqual([
      ["gtin-a", "undercut"],
      ["gtin-b", "target_reached"],
    ]);
    const stored = await listAlerts(db);
    expect(stored.map((a) => a.kind).sort()).toEqual(["target_reached", "undercut"]);
    expect(stored.find((a) => a.kind === "undercut")?.detail).toEqual({ homeStore: "techzone", homeCents: 800 });
  });
});

describe("Service", () => {
  it("groups listings across stores and works out the home store's position", async () => {
    const products = await new Service(connection.db, config).products();
    const a = products.find((p) => p.key === "gtin-a")!;
    expect(a.offers.map((o) => [o.store, o.priceCents])).toEqual([
      ["megamart", 790],
      ["techzone", 800],
    ]);
    expect(a).toMatchObject({ position: "priciest", gapPercent: 1.3 });
    expect(products.find((p) => p.key === "gtin-b")).toMatchObject({ watched: true, targetCents: 1850 });
  });

  it("filters to products where a competitor is cheaper than the home store", async () => {
    // "a" (790 vs 800) and "b" (1800 vs 2000) are both cheaper at MegaMart; "c" is TechZone-only.
    const undercut = await new Service(connection.db, config).products({ status: "undercut" });
    expect(undercut.map((p) => p.key).sort()).toEqual(["gtin-a", "gtin-b"]);
  });
});

describe("settings", () => {
  it("saves valid changes and rejects invalid ones", async () => {
    const db = connection.db;
    const saved = await updateSettings(db, config, { alertMinDropPercent: 8, schedule: "0 */6 * * *" });
    expect(saved).toMatchObject({ alertMinDropPercent: 8, schedule: "0 */6 * * *" });
    expect((await getSettings(db, config)).alertMinDropPercent).toBe(8);

    await expect(updateSettings(db, config, { schedule: "every tuesday" })).rejects.toThrow(/cron/);
    await expect(updateSettings(db, config, { homeStore: "nowhere" })).rejects.toThrow(/home store/);
  });
});
