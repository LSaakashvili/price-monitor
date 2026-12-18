import type { ReactNode } from "react";
import { Link } from "react-router";
import type { AlertItem, AlertKind } from "../../../src/shared/api";
import { money, percent, relative } from "../lib/format";
import { useStores } from "../lib/stores";
import { IconBox, IconTarget, IconTrendDown, IconUndercut } from "./icons";
import { Badge, cx } from "./ui";

// One alert, worded for a person: what happened, where, and the numbers behind it.

export const alertMeta: Record<AlertKind, { label: string; icon: ReactNode; className: string }> = {
  undercut: { label: "Undercut", icon: <IconUndercut size={14} />, className: "bg-up-soft text-up" },
  price_drop: { label: "Price drop", icon: <IconTrendDown size={14} />, className: "bg-down-soft text-down" },
  target_reached: { label: "Target hit", icon: <IconTarget size={14} />, className: "bg-accent-soft text-accent" },
  back_in_stock: { label: "Back in stock", icon: <IconBox size={14} />, className: "bg-warn-soft text-warn" },
};

export function AlertRow({ alert, compact, showProduct = true }: { alert: AlertItem; compact?: boolean; showProduct?: boolean }) {
  const stores = useStores();
  const meta = alertMeta[alert.kind];
  const store = <span className="text-fg">{stores.name(alert.store)}</span>;
  // On a product's own page the name would repeat the heading, so say "this product" instead.
  const link = (
    <Link to={`/products/${encodeURIComponent(alert.productKey)}`} className="font-medium text-fg hover:underline">
      {alert.title}
    </Link>
  );
  const product = showProduct ? link : "this product";
  const Product = showProduct ? link : "This product";
  const m = (cents: number | undefined) => <span className="num text-fg">{money(cents, alert.currency, { compact: true })}</span>;

  let sentence: ReactNode;
  let numbers: ReactNode;
  switch (alert.kind) {
    case "undercut":
      sentence = (
        <>
          {store} went below you on {product}
        </>
      );
      numbers = (
        <>
          {m(alert.afterCents)} vs your {m(alert.detail.homeCents)}
        </>
      );
      break;
    case "price_drop":
      sentence = (
        <>
          {Product} dropped <span className="num text-down">{percent(alert.percent)}</span> at {store}
        </>
      );
      numbers = (
        <>
          <span className="num line-through">{money(alert.beforeCents, alert.currency, { compact: true })}</span> → {m(alert.afterCents)}
        </>
      );
      break;
    case "target_reached":
      sentence = (
        <>
          {Product} reached your target at {store}
        </>
      );
      numbers = (
        <>
          {m(alert.afterCents)} · target {m(alert.detail.targetCents)}
        </>
      );
      break;
    case "back_in_stock":
      sentence = (
        <>
          {Product} is back in stock at {store}
        </>
      );
      numbers = <>{m(alert.afterCents)}</>;
      break;
  }

  return (
    <div className={cx("flex gap-3 border-b border-line-soft last:border-0", compact ? "px-4 py-2.5" : "px-4 py-3")}>
      <span className={cx("grid size-7 shrink-0 place-items-center rounded-md", meta.className)} title={meta.label}>
        {meta.icon}
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-5 text-muted">
        <p>{sentence}</p>
        <p className="text-xs text-faint">{numbers}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="num text-2xs text-faint">{relative(alert.createdAt)}</span>
        {!compact && alert.delivered && <Badge>{alert.delivered === "telegram" ? "Sent to Telegram" : "Logged"}</Badge>}
      </div>
    </div>
  );
}
