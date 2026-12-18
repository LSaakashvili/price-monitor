import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import type { AlertItem, AlertKind } from "../../../src/shared/api";
import { AlertRow, alertMeta } from "../components/AlertRow";
import { IconAlerts, IconChevronRight } from "../components/icons";
import { Badge, Button, Empty, ErrorState, PageHeader, Panel, Segmented, Skeleton } from "../components/ui";
import { queries } from "../lib/api";
import { date, percent } from "../lib/format";
import { useStores } from "../lib/stores";

// Every alert the rules have raised, grouped by day, next to the rules themselves.

type Filter = "all" | AlertKind;

export function Alerts() {
  const [params, setParams] = useSearchParams();
  const kinds: AlertKind[] = ["undercut", "price_drop", "target_reached", "back_in_stock"];
  const param = params.get("kind");
  const filter: Filter = kinds.includes(param as AlertKind) ? (param as AlertKind) : "all";

  // Filtering happens on the server, so every alert of a kind is reachable, not just
  // the ones that happen to be in the first page.
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(queries.alerts(filter === "all" ? undefined : filter));
  const visible = data?.pages.flatMap((page) => page.items) ?? [];
  const counts = data?.pages[0]?.counts;
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : undefined;

  return (
    <>
      <PageHeader title="Alerts" description="What changed and deserved your attention, newest first." />
      <div className="mb-4 overflow-x-auto">
        <Segmented
          value={filter}
          onChange={(v) => setParams(v === "all" ? {} : { kind: v }, { replace: true })}
          options={[{ value: "all" as Filter, label: "All", count: total }, ...kinds.map((k) => ({ value: k as Filter, label: alertMeta[k].label, count: counts?.[k] }))]}
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {error ? (
            <ErrorState error={error} />
          ) : isPending ? (
            <Skeleton className="h-96" />
          ) : visible.length === 0 ? (
            <Panel>
              <Empty icon={<IconAlerts />} title="No alerts here yet" body="Alerts appear after a scrape finds a change that matches your rules." />
            </Panel>
          ) : (
            byDay(visible).map(([day, items]) => (
              <Panel key={day} title={day} subtitle={`${items.length} alert${items.length === 1 ? "" : "s"}`}>
                {items.map((a) => (
                  <AlertRow key={a.id} alert={a} />
                ))}
              </Panel>
            ))
          )}
          {hasNextPage && (
            <Button className="w-full" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
              {isFetchingNextPage ? "Loading…" : "Load older alerts"}
            </Button>
          )}
        </div>
        <RulesCard />
      </div>
    </>
  );
}

function RulesCard() {
  const { data } = useQuery(queries.settings());
  const stores = useStores();
  if (!data) return <Skeleton className="h-64" />;
  const s = data.settings;

  const rules = [
    { kind: "undercut" as const, on: s.alertUndercut && Boolean(s.homeStore), text: s.homeStore ? `A competitor goes below ${stores.name(s.homeStore)}'s price` : "Needs a home store" },
    { kind: "price_drop" as const, on: true, text: `Any price falls by ${percent(s.alertMinDropPercent, { signed: false, digits: 0 })} or more` },
    { kind: "target_reached" as const, on: true, text: "A watched product reaches its target price" },
    { kind: "back_in_stock" as const, on: s.alertBackInStock, text: "Something sold out is available again" },
  ];

  return (
    <Panel title="Rules" actions={<Link to="/settings" className="flex items-center gap-1 text-xs text-muted hover:text-fg">Edit <IconChevronRight size={12} /></Link>}>
      <ul className="divide-y divide-line-soft">
        {rules.map((r) => (
          <li key={r.kind} className="flex gap-3 px-4 py-3">
            <span className={`grid size-7 shrink-0 place-items-center rounded-md ${alertMeta[r.kind].className} ${r.on ? "" : "opacity-40 grayscale"}`}>{alertMeta[r.kind].icon}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{alertMeta[r.kind].label}</p>
              <p className="text-xs text-muted">{r.text}</p>
            </div>
            {!r.on && <Badge>Off</Badge>}
          </li>
        ))}
      </ul>
      <div className="border-t border-line-soft px-4 py-3 text-xs text-muted">
        Delivered to{" "}
        {data.telegram ? <span className="text-fg">Telegram</span> : <span>the server log. Add a Telegram bot in <code className="num text-fg">.env</code> to get them on your phone.</span>}
      </div>
    </Panel>
  );
}

function byDay(alerts: AlertItem[]) {
  const groups = new Map<string, AlertItem[]>();
  const today = new Date().toDateString();
  const yesterday = new Date(Date.now() - 86_400_000).toDateString();
  for (const a of alerts) {
    const d = new Date(a.createdAt);
    const label = d.toDateString() === today ? "Today" : d.toDateString() === yesterday ? "Yesterday" : date(d);
    groups.set(label, [...(groups.get(label) ?? []), a]);
  }
  return [...groups];
}
