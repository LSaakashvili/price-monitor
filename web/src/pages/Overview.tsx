import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "react-router";
import type { Overview as OverviewData, StoreHealth } from "../../../src/shared/api";
import { AlertRow } from "../components/AlertRow";
import { TrendArea } from "../components/charts/Sparkline";
import { type ChartSeries, TimeChart } from "../components/charts/TimeChart";
import { IconAlerts, IconChevronRight, IconTarget, IconTrendDown, IconUndercut } from "../components/icons";
import { Delta, Empty, ErrorState, Gap, PageHeader, Panel, Segmented, Skeleton, StoreDot, StoreName, cx } from "../components/ui";
import { queries } from "../lib/api";
import { useCountUp } from "../lib/hooks";
import { date, duration, money, percent, plural, relative, share } from "../lib/format";
import { storeColor, useStores } from "../lib/stores";
import { Onboarding } from "./Onboarding";

// The first screen: where "your" prices stand against the competition right now, how
// that changed over time, and what needs attention.

export function Overview() {
  const { data, error, isPending } = useQuery(queries.overview());
  const { data: meta } = useQuery(queries.meta());
  const stores = useStores();

  if (meta?.empty) return <Onboarding />;
  if (error) return <ErrorState error={error} />;

  const home = data?.homeStore ? stores.name(data.homeStore) : null;
  const rivals = (data?.kpis.stores ?? 1) - (data?.homeStore ? 1 : 0);

  return (
    <>
      <PageHeader
        title="Overview"
        description={
          data
            ? home
              ? `How ${home} is priced against ${plural(rivals, "competitor")} across ${plural(data.kpis.products, "product")}.`
              : `${plural(data.kpis.products, "product")} tracked across ${plural(data.kpis.stores, "store")}.`
            : "Loading…"
        }
      />
      {isPending || !data ? <OverviewSkeleton /> : <OverviewBody data={data} />}
    </>
  );
}

function OverviewBody({ data }: { data: OverviewData }) {
  const { kpis, position } = data;
  const comparable = position ? position.cheapest + position.middle + position.priciest : 0;
  const homeIndex = data.homeStore ? data.index.slice(-30).flatMap((p) => p.values[data.homeStore!] ?? []) : [];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {position ? (
          <Kpi
            icon={<IconTarget size={15} />}
            label="Price position"
            value={kpis.cheapestShare === null ? null : kpis.cheapestShare * 100}
            format={(n) => `${Math.round(n)}%`}
            note={`Cheapest on ${position.cheapest} of ${comparable} shared products`}
          >
            <PositionBar cheapest={position.cheapest} middle={position.middle} priciest={position.priciest} />
          </Kpi>
        ) : (
          <Kpi icon={<IconTarget size={15} />} label="Products tracked" value={kpis.products} format={(n) => String(Math.round(n))} note={`${kpis.listings} listings`} />
        )}
        <Kpi
          icon={<IconTrendDown size={15} />}
          label="Average gap to cheapest"
          value={kpis.avgGap}
          format={(n) => percent(Math.round(n * 10) / 10)}
          tone={(kpis.avgGap ?? 0) > 0 ? "text-warn" : "text-down"}
          note="Your price vs the cheapest competitor"
        >
          {homeIndex.length > 1 && data.homeStore && (
            <div>
              <TrendArea values={homeIndex} color={storeColor(data.homeStore)} />
              <p className="mt-2 text-2xs text-faint">Your price index, last 30 days</p>
            </div>
          )}
        </Kpi>
        <Kpi
          icon={<IconUndercut size={15} />}
          label="Undercut right now"
          value={kpis.undercut}
          format={(n) => String(Math.round(n))}
          note="Products where a competitor is cheaper"
          to="/products?status=undercut"
        >
          <UndercutBy counts={data.undercutBy} />
        </Kpi>
        <Kpi
          icon={<IconAlerts size={15} />}
          label="Alerts in the last 24h"
          value={kpis.alerts24h}
          format={(n) => String(Math.round(n))}
          note={data.lastRun ? `Last checked ${relative(data.lastRun.startedAt)}` : "No runs yet"}
          to="/alerts"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <IndexPanel data={data} className="xl:col-span-2" />
        <Panel
          title="Undercut now"
          subtitle="Biggest gaps between you and the cheapest competitor"
          actions={<SeeAll to="/products?status=undercut" />}
        >
          {data.undercut.length === 0 ? (
            <Empty title="Nobody is cheaper than you" body="When a competitor goes below your price, it shows up here." />
          ) : (
            <ul>
              {data.undercut.map((p) => {
                const rival = p.offers.find((o) => o.inStock && o.store !== data.homeStore)!;
                return (
                  <li key={p.key}>
                    <Link to={`/products/${encodeURIComponent(p.key)}`} className="flex items-center gap-3 border-b border-line-soft px-5 py-3 transition-colors last:border-0 hover:bg-white/[0.025]">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px]">{p.title}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-faint">
                          <StoreDot store={rival.store} size={6} />
                          <span className="num text-muted">{money(rival.priceCents, p.currency, { compact: true })}</span>
                          <span>vs your</span>
                          <span className="num text-muted">{money(p.home?.priceCents, p.currency, { compact: true })}</span>
                        </p>
                      </div>
                      <Gap value={p.gapPercent} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel title="Biggest moves" subtitle="Price changes over the last 7 days" className="xl:col-span-2" bodyClassName="overflow-x-auto">
          {data.movers.length === 0 ? (
            <Empty title="Prices held steady this week" />
          ) : (
            <table className="w-full min-w-[600px] table-fixed text-[13px]">
              <colgroup>
                <col />
                <col className="w-[150px]" />
                <col className="w-[96px]" />
                <col className="w-[96px]" />
                <col className="w-[90px]" />
              </colgroup>
              <thead>
                <tr className="text-left">
                  <th className="label px-5 py-2.5 font-medium">Product</th>
                  <th className="label px-5 py-2.5 font-medium">Store</th>
                  <th className="label px-5 py-2.5 text-right font-medium">Was</th>
                  <th className="label px-5 py-2.5 text-right font-medium">Now</th>
                  <th className="label px-5 py-2.5 text-right font-medium">Change</th>
                </tr>
              </thead>
              <tbody>
                {data.movers.map((m) => (
                  <tr key={`${m.key}-${m.store}`} className="border-t border-line-soft transition-colors hover:bg-white/[0.025]">
                    <td className="px-5 py-2.5">
                      <Link to={`/products/${encodeURIComponent(m.key)}`} className="block truncate hover:underline">
                        {m.title}
                      </Link>
                    </td>
                    <td className="px-5 py-2.5 whitespace-nowrap text-muted">
                      <StoreName id={m.store} />
                    </td>
                    <td className="num px-5 py-2.5 text-right text-faint">{money(m.beforeCents, m.currency, { compact: true })}</td>
                    <td className="num px-5 py-2.5 text-right">{money(m.afterCents, m.currency, { compact: true })}</td>
                    <td className="px-5 py-2.5 text-right">
                      <Delta value={m.percent} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel title="Latest alerts" actions={<SeeAll to="/alerts" />}>
          {data.alerts.length === 0 ? <Empty title="No alerts yet" /> : data.alerts.slice(0, 6).map((a) => <AlertRow key={a.id} alert={a} compact />)}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {data.health
          .filter((h) => h.store.enabled)
          .map((h) => (
            <HealthCard key={h.store.id} health={h} />
          ))}
      </div>
    </div>
  );
}

function IndexPanel({ data, className }: { data: OverviewData; className?: string }) {
  const stores = useStores();
  const [days, setDays] = useState<"30" | "90">("90");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const ids = useMemo(() => [...new Set(data.index.flatMap((p) => Object.keys(p.values)))], [data.index]);
  const series = useMemo<ChartSeries[]>(() => {
    const points = data.index.slice(-Number(days));
    return ids
      .filter((id) => !hidden.has(id))
      .map((id) => ({
        id,
        label: stores.name(id),
        color: storeColor(id),
        emphasis: id === data.homeStore,
        points: points.map((p) => ({ t: new Date(p.day).getTime(), v: p.values[id] ?? null })),
      }));
  }, [data.index, data.homeStore, ids, hidden, days, stores.name]);

  const latest = data.index.at(-1)?.values ?? {};

  return (
    <Panel
      className={className}
      title="Price index"
      subtitle="Each store's price level on the products it shares with others · 100 = market average"
      actions={
        <Segmented
          size="sm"
          value={days}
          onChange={setDays}
          options={[
            { value: "30", label: "30d" },
            { value: "90", label: "90d" },
          ]}
        />
      }
    >
      <div className="flex flex-wrap gap-2 px-5 pt-4">
        {ids.map((id) => {
          const off = hidden.has(id);
          return (
            <button
              key={id}
              onClick={() => setHidden((h) => (h.has(id) ? new Set([...h].filter((x) => x !== id)) : new Set([...h, id])))}
              className={cx(
                "flex h-7 items-center gap-2 rounded-full border pr-3 pl-2.5 text-xs transition-[opacity,background-color]",
                off ? "border-line-soft opacity-40" : "border-line bg-white/[0.03] hover:bg-white/[0.06]",
              )}
            >
              <StoreDot store={id} />
              <span>{stores.name(id)}</span>
              <span className="num text-muted">{latest[id]?.toFixed(1) ?? "–"}</span>
            </button>
          );
        })}
      </div>
      <TimeChart
        className="px-3 pt-3 pb-3"
        series={series}
        height={300}
        reference={{ value: 100, label: "Market average" }}
        yFormat={(v) => v.toFixed(0)}
        xFormat={(t) => date(new Date(t))}
        tooltipTitle={(t) => date(new Date(t))}
      />
    </Panel>
  );
}

function HealthCard({ health }: { health: StoreHealth }) {
  const last = health.recent[0];
  return (
    <Link to="/stores" className="card p-5 transition-colors hover:bg-raised">
      <div className="flex items-center gap-2">
        <StoreName id={health.store.id} className="text-[13px] font-medium" />
        <span className="ml-auto text-2xs text-faint">{health.store.method}</span>
      </div>
      <div className="mt-4 flex items-end gap-[3px]" aria-label="Recent runs">
        {Array.from({ length: 20 }, (_, i) => health.recent[19 - i]).map((r, i) => (
          <span
            key={i}
            title={r ? `${relative(r.at)} · ${r.ok ? `${r.products} products` : r.error}` : undefined}
            className={cx("h-6 flex-1 rounded-[3px]", !r ? "bg-white/[0.04]" : r.ok ? "bg-down/75" : "bg-up")}
          />
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-3 text-xs">
        <Stat label="Success" value={share(health.successRate)} />
        <Stat label="Last run" value={duration(last?.durationMs)} />
        <Stat label="Products" value={String(health.listings)} />
      </dl>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-2xs text-faint">{label}</dt>
      <dd className="num mt-0.5 text-muted">{value}</dd>
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  format,
  tone,
  note,
  children,
  to,
}: {
  icon: ReactNode;
  label: string;
  value: number | null;
  format: (n: number) => string;
  tone?: string;
  note?: string;
  children?: ReactNode;
  to?: string;
}) {
  const shown = useCountUp(value ?? 0);
  const body = (
    <>
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 place-items-center rounded-lg border border-line-soft bg-white/[0.04] text-muted shadow-[inset_0_1px_0_#ffffff0d]">{icon}</span>
        <p className="label text-muted">{label}</p>
        {to && <IconChevronRight size={14} className="ml-auto text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-muted" />}
      </div>
      <p className={cx("figure mt-5 text-[36px]", tone)}>{value === null ? "–" : format(shown)}</p>
      {note && <p className="mt-2 text-xs text-faint">{note}</p>}
      {children && <div className="mt-auto pt-5">{children}</div>}
    </>
  );
  const className = "card group relative flex flex-col p-5";
  return to ? (
    <Link to={to} className={cx(className, "transition-colors hover:bg-raised")}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Which competitors are doing the undercutting, as small proportional bars. */
function UndercutBy({ counts }: { counts: Record<string, number> }) {
  const stores = useStores();
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  if (!entries.length) return null;
  return (
    <ul className="space-y-2">
      {entries.map(([store, n]) => (
        <li key={store} className="flex items-center gap-2.5 text-xs">
          <span className="w-20 truncate text-muted">{stores.name(store)}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.05]">
            <span className="block h-full rounded-full" style={{ width: `${(n / max) * 100}%`, background: storeColor(store) }} />
          </span>
          <span className="num w-5 text-right text-muted">{n}</span>
        </li>
      ))}
    </ul>
  );
}

function PositionBar({ cheapest, middle, priciest }: { cheapest: number; middle: number; priciest: number }) {
  const total = cheapest + middle + priciest || 1;
  const parts = [
    { n: cheapest, label: "cheapest", color: "bg-down" },
    { n: middle, label: "middle", color: "bg-warn" },
    { n: priciest, label: "priciest", color: "bg-up" },
  ];
  return (
    <div>
      <div className="flex h-2 gap-[3px] overflow-hidden rounded-full">
        {parts.map((p) => (
          <span key={p.label} className={cx(p.color, "first:rounded-l-full last:rounded-r-full")} style={{ width: `${(p.n / total) * 100}%` }} />
        ))}
      </div>
      <div className="mt-2.5 flex gap-3 text-2xs text-faint">
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-1">
            <span className={cx("size-1.5 rounded-full", p.color)} />
            <span className="num text-muted">{p.n}</span> {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function SeeAll({ to }: { to: string }) {
  return (
    <Link to={to} className="flex items-center gap-1 text-xs text-muted hover:text-fg">
      See all <IconChevronRight size={12} />
    </Link>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[214px]" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Skeleton className="h-[420px] xl:col-span-2" />
        <Skeleton className="h-[420px]" />
      </div>
    </div>
  );
}
