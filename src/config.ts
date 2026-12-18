import { existsSync } from "node:fs";
import { z } from "zod";

// Settings come from environment variables, optionally loaded from a .env file.
// Every value has a sensible default, so the project runs with no setup at all.

const optional = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();

const schema = z.object({
  DATABASE_URL: optional,
  DATA_DIR: z.string().default("./data"),

  TELEGRAM_BOT_TOKEN: optional,
  TELEGRAM_CHAT_ID: optional,
  ALERT_MIN_DROP_PERCENT: z.coerce.number().min(0).max(100).default(5),

  SCHEDULE: z.string().default("0 8 * * *"),
  PROXIES: optional,
  REQUEST_DELAY_MS: z.coerce.number().int().min(0).default(1000),
  BROWSER_CHANNEL: optional,

  STORES: z.string().default("techzone,megamart,gadgetly"),
  // Empty disables the "your price vs competitors" views.
  HOME_STORE: z.string().trim().default("techzone").transform((v) => v || undefined),

  PORT: z.coerce.number().int().default(4100),
  DEMO_URL: z.url().default("http://localhost:4200"),
});

export type Config = {
  databaseUrl: string | undefined;
  dataDir: string;
  telegram: { token: string; chatId: string } | undefined;
  alertMinDropPercent: number;
  schedule: string;
  proxies: string[];
  requestDelayMs: number;
  browserChannel: string | undefined;
  /** Stores scraped by default, by id. */
  stores: string[];
  /** The store whose prices are compared against the others ("your" shop). */
  homeStore: string | undefined;
  port: number;
  demoUrl: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    dataDir: e.DATA_DIR,
    // Alerts need both values; with only one of them we fall back to console output.
    telegram: e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_CHAT_ID ? { token: e.TELEGRAM_BOT_TOKEN, chatId: e.TELEGRAM_CHAT_ID } : undefined,
    alertMinDropPercent: e.ALERT_MIN_DROP_PERCENT,
    schedule: e.SCHEDULE,
    proxies: (e.PROXIES ?? "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean),
    requestDelayMs: e.REQUEST_DELAY_MS,
    browserChannel: e.BROWSER_CHANNEL,
    stores: e.STORES.split(",").map((s) => s.trim()).filter(Boolean),
    homeStore: e.HOME_STORE,
    port: e.PORT,
    demoUrl: e.DEMO_URL.replace(/\/$/, ""),
  };
}

/** Loads .env from the working directory if there is one (Node's built-in loader, no dotenv needed). */
export function loadEnvFile(path = ".env") {
  if (existsSync(path)) process.loadEnvFile(path);
}
