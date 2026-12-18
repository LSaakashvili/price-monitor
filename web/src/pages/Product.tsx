import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import type { ProductDetail } from "../../../src/shared/api";
import { AlertRow } from "../components/AlertRow";
import { type ChartSeries, TimeChart } from "../components/charts/TimeChart";
import { IconArrowLeft, IconExternal } from "../components/icons";
import { WatchControl } from "../components/WatchButton";
import { Badge, Empty, ErrorState, Panel, PositionBadge, Segmented, Skeleton, StoreName, cx } from "../components/ui";
import { queries } from "../lib/api";
import { date, dateTime, money, percent, relative } from "../lib/format";
import { storeColor, useStores } from "../lib/stores";

// One product across every store: current offers, full price history, and the alerts
// it has raised.

type Range = "7" | "30" | "90" | "all";

export function Product() {
  const { key = "" } = useParams();
  const { data, error, isPending } = useQuery(queries.product(key));

  return (
    <>
      <Link to="/products" className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg">
        <IconArrowLeft size={12} /> Products
      </Link>
      {error ? <ErrorState error={error} /> : isPending ? <ProductSkeleton /> : <ProductBody product={data} />}
    </>
  );
}

function ProductBody({ product }: { product: ProductDetail }) {
  const stores = useStores();
  const cheapest = product.best?.priceCents;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-[-0.01em]">{product.title}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
            {product.brand && <span>{product.brand}</span>}
            {product.category && <span className="text-faint">·</span>}
            {product.category && <span>{product.category}</span>}
            {product.gtin && <span className="text-faint">·</span>}
            {product.gtin && <span className="num text-xs text-faint">EAN {product.gtin}</span>}
            {product.position && <PositionBadge position={product.position} />}
          </p>
        </div>
        <WatchControl product={product} />
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(210px, 1fr))` }}>
        {product.offers.map((o) => {
          const vsBest = cheapest && o.inStock ? ((o.priceCents - cheapest) / cheapest) * 100 : null;
          const isBest = o.listingId === product.best?.listingId;
          return (
            <div key={o.listingId} className={cx("relative rounded-lg border bg-panel p-4", isBest ? "border-down/40" : "border-line")}>
              <div className="flex items-center justify-between gap-2">
                <StoreName id={o.store} className="text-[13px]" />
                <a href={o.url} target="_blank" rel="noreferrer" className="text-faint hover:text-fg" aria-label={`Open on ${stores.name(o.store)}`}>
                  <IconExternal size={14} />
                </a>
              </div>
              <p className={cx("num mt-3 text-2xl font-medium tracking-tight", !o.inStock && "text-faint line-through")}>{money(o.priceCents, product.currency)}</p>
              <div className="mt-2 flex items-center gap-2 text-xs">
                {!o.inStock ? (
                  <Badge tone="up">Out of stock</Badge>
                ) : isBest ? (
                  <Badge tone="down">Cheapest</Badge>
                ) : (
                  <span className="num text-up">{percent(vsBest)} vs cheapest</span>
                )}
                <span className="ml-auto text-faint">{relative(o.checkedAt)}</span>
              </div>
            </div>
          );
        })}
      </div>

      <HistoryPanel product={product} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Fact label="Lowest ever" value={money(product.stats.lowest?.priceCents, product.currency)} note={product.stats.lowest && `${stores.name(product.stats.lowest.store)} · ${date(product.stats.lowest.at)}`} />
        <Fact label="Highest ever" value={money(product.stats.highest?.priceCents, product.currency)} note={product.stats.highest && `${stores.name(product.stats.highest.store)} · ${date(product.stats.highest.at)}`} />
        <Fact label="30-day average" value={money(product.stats.avg30 === null ? null : Math.round(product.stats.avg30 / 100) * 100, product.currency)} note="Best price per day" />
        <Fact label="Volatility" value={percent(product.stats.volatility, { signed: false })} note="How much the best price moves" />
        <Fact label="Tracked since" value={product.stats.trackedSince ? date(product.stats.trackedSince) : "–"} note={`${product.stats.snapshots.toLocaleString("en-US")} price checks`} />
      </div>

      {product.home && product.gapPercent !== null && (
        <p className="text-xs text-muted">
          {product.gapPercent > 0 ? (
            <>
              {stores.name(product.home.store)} is <span className="num text-warn">{percent(product.gapPercent, { signed: false })}</span> dearer than the cheapest competitor.
            </>
          ) : product.gapPercent < 0 ? (
            <>
              {stores.name(product.home.store)} is the cheapest, <span className="num text-down">{percent(-product.gapPercent, { signed: false })}</span> below the next store.
            </>
          ) : (
            <>{stores.name(product.home.store)} matches the cheapest competitor.</>
          )}
        </p>
      )}

      <Panel title="Alerts for this product" subtitle={`${product.alerts.length} most recent`}>
        {product.alerts.length === 0 ? <Empty title="No alerts yet" /> : product.alerts.map((a) => <AlertRow key={a.id} alert={a} showProduct={false} />)}
      </Panel>
    </div>
  );
}

function HistoryPanel({ product }: { product: ProductDetail }) {
  const stores = useStores();
  const [range, setRange] = useState<Range>("90");

  const series = useMemo<ChartSeries[]>(() => {
    const from = range === "all" ? 0 : Date.now() - Number(range) * 86_400_000;
    return product.series.map((s) => {
      const points = s.points.map((p) => ({ t: new Date(p.at).getTime(), v: p.inStock ? p.priceCents : null }));
      // Keep the last point before the window so the line starts at the left edge.
      const firstInside = points.findIndex((p) => p.t >= from);
      const visible = firstInside > 0 ? [{ ...points[firstInside - 1]!, t: from }, ...points.slice(firstInside)] : firstInside === 0 ? points : points.slice(-1);
      return { id: s.store, label: stores.name(s.store), color: storeColor(s.store), emphasis: s.store === stores.home, points: visible };
    });
  }, [product.series, range, stores]);

  return (
    <Panel
      title="Price history"
      subtitle="Gaps are periods when the store had it out of stock"
      actions={
        <Segmented
          size="sm"
          value={range}
          onChange={setRange}
          options={[
            { value: "7", label: "7d" },
            { value: "30", label: "30d" },
            { value: "90", label: "90d" },
            { value: "all", label: "All" },
          ]}
        />
      }
    >
      <div className="flex flex-wrap gap-4 px-4 pt-3 text-xs text-muted">
        {product.series.map((s) => (
          <StoreName key={s.store} id={s.store} />
        ))}
      </div>
      <TimeChart
        className="px-2 pt-2 pb-2"
        series={series}
        height={300}
        step
        reference={product.targetCents ? { value: product.targetCents, label: `Your target ${money(product.targetCents, product.currency, { compact: true })}` } : undefined}
        yFormat={(v) => money(Math.round(v / 100) * 100, product.currency, { compact: true })}
        xFormat={(t) => date(new Date(t))}
        tooltipTitle={(t) => dateTime(new Date(t))}
      />
    </Panel>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <div className="card p-5">
      <p className="label">{label}</p>
      <p className="num mt-2 text-lg font-medium">{value}</p>
      {note && <p className="mt-1 truncate text-xs text-faint">{note}</p>}
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-96" />
      <div className="grid grid-cols-3 gap-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-[118px]" />
        ))}
      </div>
      <Skeleton className="h-[380px]" />
    </div>
  );
}
