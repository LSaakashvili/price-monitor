#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { Command } from "commander";
import { loadConfig, loadEnvFile } from "./config.js";
import { toCsv } from "./csv.js";
import { type Connection, connect, migrate } from "./db/client.js";
import { log } from "./log.js";
import { createNotifier } from "./notify.js";
import { runScrape } from "./pipeline.js";
import { fullHistory } from "./queries.js";
import { createServer } from "./server/app.js";
import { getSettings } from "./settings.js";
import { findStores, stores } from "./stores/index.js";

loadEnvFile();
const config = loadConfig();

/** Opens the database, makes sure the schema is current, runs `work`, and always closes it. */
async function withDatabase<T>(work: (connection: Connection) => Promise<T>): Promise<T> {
  const connection = await connect(config);
  try {
    await migrate(connection);
    return await work(connection);
  } finally {
    await connection.close();
  }
}

const program = new Command()
  .name("price-monitor")
  .description("Monitor competitor prices across online stores, with history, alerts and a dashboard.");

program
  .command("serve")
  .description("Start the dashboard and API, and scrape on the configured schedule")
  .option("--port <port>", "port to listen on", (v) => Number.parseInt(v, 10))
  .option("--no-schedule", "don't run scheduled scrapes")
  .option("--now", "start a scrape right away")
  .action(async (options: { port?: number; schedule: boolean; now?: boolean }) => {
    // Long-running: the connection stays open until the process is stopped.
    const connection = await connect(config);
    await migrate(connection);
    const { app, runner } = createServer({ db: connection.db, config, log, schedule: options.schedule });
    const port = options.port ?? config.port;
    const server = serve({ fetch: app.fetch, port }, () => log.info(`Dashboard on http://localhost:${port}`));
    if (options.now) void runner.start("manual").catch(() => {});

    const stop = () => {
      runner.stop();
      server.close();
      void connection.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });

program
  .command("scrape")
  .description("Scrape once, save prices and send alerts")
  .option("-s, --store <ids...>", "only these stores (see `stores`)")
  .option("-p, --pages <n>", "max listing pages per store", (v) => Number.parseInt(v, 10), 50)
  .option("--no-alerts", "save prices but don't send alerts")
  .action((options: { store?: string[]; pages: number; alerts: boolean }) =>
    withDatabase(async ({ db }) => {
      const settings = await getSettings(db, config);
      const result = await runScrape(
        { db, config, log, notifier: options.alerts ? createNotifier(config, log) : undefined },
        findStores(options.store ?? settings.stores),
        { maxPages: options.pages, trigger: "cli" },
      );
      if (result.status === "failed") process.exitCode = 1;
    }),
  );

program
  .command("seed")
  .description("Import price history for the bundled demo shops")
  .option("-d, --days <n>", "days of history", (v) => Number.parseInt(v, 10), 90)
  .option("--reset", "replace existing data")
  .action((options: { days: number; reset?: boolean }) =>
    withDatabase(async ({ db }) => {
      // Imported lazily: the demo code isn't needed for anything else.
      const { seedDemo } = await import("../demo/seed.js");
      await seedDemo(db, config, log, { days: options.days, reset: Boolean(options.reset) });
    }),
  );

program
  .command("stores")
  .description("List the stores that can be scraped")
  .action(() => {
    for (const s of stores) console.log(`${s.id.padEnd(20)} ${s.method.padEnd(32)} ${s.homepage(config)}`);
  });

program
  .command("migrate")
  .description("Create or update the database tables")
  .action(() => withDatabase(async ({ kind }) => log.info(`Database is up to date (${kind})`)));

program
  .command("export")
  .description("Write the full price history to a CSV file")
  .option("-o, --out <file>", "output file", `price-history-${new Date().toISOString().slice(0, 10)}.csv`)
  .action((options: { out: string }) =>
    withDatabase(async ({ db }) => {
      const csv = toCsv(await fullHistory(db), [
        { header: "scraped_at", value: (r) => r.scrapedAt },
        { header: "store", value: (r) => r.store },
        { header: "gtin", value: (r) => r.gtin ?? "" },
        { header: "title", value: (r) => r.title },
        { header: "price", value: (r) => (r.priceCents / 100).toFixed(2) },
        { header: "currency", value: (r) => r.currency },
        { header: "in_stock", value: (r) => r.inStock },
        { header: "url", value: (r) => r.url },
      ]);
      writeFileSync(options.out, csv);
      log.info(`Saved ${options.out}`);
    }),
  );

program.parseAsync().catch((error: unknown) => {
  log.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
