import { Cron } from "croner";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Database } from "./db/client.js";
import { settings as settingsTable } from "./db/schema.js";
import type { Settings as SettingsShape } from "./shared/api.js";
import { storeById } from "./stores/index.js";

// Settings that can be changed from the dashboard while the app runs. Environment
// variables provide the defaults; anything saved from the dashboard overrides them.

// The fields on their own. Kept separate from the cross-field checks below because zod
// can only make a plain object schema partial, which is what the PUT endpoint needs.
const fields = z.object({
  /** Cron expression for scheduled runs, in server time. */
  schedule: z.string().trim().refine(isValidCron, "Not a valid cron expression"),
  /** Smallest drop, in percent, that raises a price-drop alert. */
  alertMinDropPercent: z.number().min(0).max(100),
  alertBackInStock: z.boolean(),
  /** Alert when a competitor goes below the home store's price. */
  alertUndercut: z.boolean(),
  /** "Your" store, compared against the others. Null turns comparison off. */
  homeStore: z.string().nullable(),
  /** Stores included in scheduled and manual runs. */
  stores: z.array(z.string()).min(1, "Pick at least one store"),
});

/** A partial update as sent by the dashboard. Unknown keys are rejected rather than ignored. */
export const settingsPatchSchema = fields.partial().strict();

/** A complete, consistent set of settings. */
export const settingsSchema = fields.superRefine((s, ctx) => {
  for (const id of s.stores) if (!storeById(id)) ctx.addIssue({ code: "custom", path: ["stores"], message: `Unknown store: ${id}` });
  if (s.homeStore && !s.stores.includes(s.homeStore)) {
    ctx.addIssue({ code: "custom", path: ["homeStore"], message: "The home store must be one of the scraped stores" });
  }
}) satisfies z.ZodType<SettingsShape>;

export type Settings = z.infer<typeof settingsSchema>;

export function defaultSettings(config: Config): Settings {
  return {
    schedule: config.schedule,
    alertMinDropPercent: config.alertMinDropPercent,
    alertBackInStock: true,
    alertUndercut: true,
    homeStore: config.homeStore && config.stores.includes(config.homeStore) ? config.homeStore : null,
    stores: config.stores,
  };
}

export async function getSettings(db: Database, config: Config): Promise<Settings> {
  const rows = await db.select().from(settingsTable);
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  // Ignore saved values that no longer validate (e.g. a store that was removed from the code).
  const merged = settingsSchema.safeParse({ ...defaultSettings(config), ...saved });
  return merged.success ? merged.data : defaultSettings(config);
}

/** Validates a partial update against the current settings and saves the changed keys. */
export async function updateSettings(db: Database, config: Config, patch: Partial<Settings>): Promise<Settings> {
  const next = settingsSchema.parse({ ...(await getSettings(db, config)), ...patch });
  const entries = Object.entries(patch).filter(([key]) => key in next);
  if (entries.length) {
    await db
      .insert(settingsTable)
      .values(entries.map(([key]) => ({ key, value: next[key as keyof Settings] })))
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: sql`excluded.value`, updatedAt: sql`now()` } });
  }
  return next;
}

export function isValidCron(expression: string) {
  try {
    new Cron(expression, { paused: true }).stop();
    return true;
  } catch {
    return false;
  }
}
