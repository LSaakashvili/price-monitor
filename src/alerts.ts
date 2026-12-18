import type { AlertDetail, AlertKind } from "./db/schema.js";
import type { ProductChange } from "./pipeline.js";
import type { Settings } from "./settings.js";

// Which changes deserve an alert. Kept free of I/O so the rules are easy to test and
// to explain: each change raises at most one alert, picking the most specific reason.
//
//   target_reached  a watched product is now at or below its target price
//   undercut        a competitor just went below the home store's price
//   back_in_stock   something that was sold out can be bought again
//   price_drop      the price fell by at least the configured percentage

export type AlertDraft = {
  productId: number;
  kind: AlertKind;
  beforeCents: number;
  afterCents: number;
  percent: number;
  detail: AlertDetail;
  change: ProductChange;
};

export type AlertContext = {
  settings: Pick<Settings, "alertMinDropPercent" | "alertBackInStock" | "alertUndercut" | "homeStore">;
  /** Target prices of watched products, by group key (null = watched without a target). */
  targets: Map<string, number | null>;
  /** The home store's current offer for each group key. */
  homeOffers: Map<string, { priceCents: number; inStock: boolean }>;
};

export function evaluateAlerts(changes: ProductChange[], ctx: AlertContext): AlertDraft[] {
  const drafts: AlertDraft[] = [];
  for (const change of changes) {
    const reason = reasonFor(change, ctx);
    if (!reason) continue;
    drafts.push({
      productId: change.productId,
      kind: reason.kind,
      beforeCents: change.before.priceCents,
      afterCents: change.after.priceCents,
      percent: change.percent,
      detail: reason.detail,
      change,
    });
  }
  return drafts;
}

function reasonFor(change: ProductChange, { settings, targets, homeOffers }: AlertContext): { kind: AlertKind; detail: AlertDetail } | undefined {
  const { before, after } = change;

  const target = targets.get(change.groupKey);
  if (target != null && after.inStock && after.priceCents <= target && (before.priceCents > target || !before.inStock)) {
    return { kind: "target_reached", detail: { targetCents: target } };
  }

  const home = settings.homeStore ? homeOffers.get(change.groupKey) : undefined;
  if (settings.alertUndercut && home?.inStock && change.store !== settings.homeStore && after.inStock) {
    const cheaperNow = after.priceCents < home.priceCents;
    const cheaperBefore = before.inStock && before.priceCents < home.priceCents;
    if (cheaperNow && !cheaperBefore) {
      return { kind: "undercut", detail: { homeStore: settings.homeStore!, homeCents: home.priceCents } };
    }
  }

  if (change.kind === "back_in_stock" && settings.alertBackInStock) return { kind: "back_in_stock", detail: {} };
  if (change.kind === "price_drop" && -change.percent >= settings.alertMinDropPercent) return { kind: "price_drop", detail: {} };
  return undefined;
}
