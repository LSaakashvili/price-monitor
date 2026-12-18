import type { AlertDraft } from "./alerts.js";
import type { Config } from "./config.js";
import type { Logger } from "./log.js";
import { formatCents } from "./scraping/price.js";
import { storeById } from "./stores/index.js";

// Where alerts go. Telegram when a bot token and chat id are configured, otherwise the
// console, so the whole flow can be tried without a bot.

export type Notifier = {
  /** Sends the alerts and returns the channel they went to. */
  notify: (alerts: AlertDraft[]) => Promise<"telegram" | "console">;
  /** Sends a one-off message, used by the "test" button in settings. */
  test: () => Promise<"telegram" | "console">;
};

// Telegram rejects messages longer than 4096 characters.
const TELEGRAM_LIMIT = 4000;

export function createNotifier(config: Config, log: Logger): Notifier {
  if (config.telegram) return telegramNotifier(config.telegram, log);
  return {
    async notify(alerts) {
      log.info(`${alerts.length} alert(s). Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID to receive them on Telegram.`);
      for (const alert of alerts) log.info(`  ${describe(alert, false)}`);
      return "console";
    },
    async test() {
      log.info("Test alert: Telegram is not configured, so alerts are printed here.");
      return "console";
    },
  };
}

function telegramNotifier(telegram: { token: string; chatId: string }, log: Logger): Notifier {
  const send = async (text: string) => {
    const res = await fetch(`https://api.telegram.org/bot${telegram.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: telegram.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Telegram responded ${res.status}: ${await res.text()}`);
  };

  return {
    async notify(alerts) {
      const header = `<b>${alerts.length} price alert${alerts.length === 1 ? "" : "s"}</b>`;
      for (const text of chunk([header, ...alerts.map((a) => describe(a, true))], TELEGRAM_LIMIT)) await send(text);
      log.info(`Sent ${alerts.length} alert(s) to Telegram`);
      return "telegram";
    },
    async test() {
      await send("✅ Price Monitor is connected. Alerts will arrive in this chat.");
      return "telegram";
    },
  };
}

/** One line per alert, e.g. "▼ 12.5% Sony WH-1000XM5 at MegaMart: ₾1,099.00 → ₾961.99". */
export function describe(alert: AlertDraft, html: boolean) {
  const { change } = alert;
  const money = (cents: number) => formatCents(cents, change.currency);
  const store = storeById(change.store)?.name ?? change.store;
  const title = html ? `<a href="${escapeHtml(change.url)}">${escapeHtml(change.title)}</a>` : change.title;
  const name = `${title} at ${store}`;

  switch (alert.kind) {
    case "target_reached":
      return `🎯 Target hit: ${name}: ${money(alert.afterCents)} (target ${money(alert.detail.targetCents ?? 0)})`;
    case "undercut": {
      const home = storeById(alert.detail.homeStore ?? "")?.name ?? alert.detail.homeStore;
      return `⚔️ Undercut: ${name} now ${money(alert.afterCents)}, ${home} is ${money(alert.detail.homeCents ?? 0)}`;
    }
    case "back_in_stock":
      return `● Back in stock: ${name}: ${money(alert.afterCents)}`;
    case "price_drop":
      return `▼ ${Math.abs(alert.percent)}% ${name}: ${money(alert.beforeCents)} → ${money(alert.afterCents)}`;
  }
}

/** Joins lines into messages no longer than `limit`, never splitting a line. */
export function chunk(lines: string[], limit: number): string[] {
  const messages: string[] = [];
  let current = "";
  for (const line of lines) {
    if (current && current.length + line.length + 1 > limit) {
      messages.push(current);
      current = "";
    }
    current = current ? `${current}\n${line}` : line;
  }
  if (current) messages.push(current);
  return messages;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
