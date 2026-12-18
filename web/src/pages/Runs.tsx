import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import type { LogEntry, RunSummary, StoreRunStats } from "../../../src/shared/api";
import { useStartRun } from "../components/RunControl";
import { IconPlay, IconRuns } from "../components/icons";
import { Badge, Button, Empty, ErrorState, PageHeader, Panel, Skeleton, StoreName, cx } from "../components/ui";
import { queries } from "../lib/api";
import { dateTime, duration, relative, time } from "../lib/format";
import { type LiveRun, useLive } from "../lib/live";
import { useStores } from "../lib/stores";

// Every scrape run: what each store returned, how many requests and retries it took,
// and the full log. A run in progress updates live.

const statusTone = { ok: "down", partial: "warn", failed: "up", running: "accent" } as const;
const statusText = { ok: "Succeeded", partial: "Partly failed", failed: "Failed", running: "Running" };
const triggerText = { manual: "Started from the dashboard", schedule: "Scheduled", cli: "Started from the command line", seed: "Imported history" };

export function Runs() {
  const { id } = useParams();
  const live = useLive();
  const start = useStartRun();
  const { data, error, isPending, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(queries.runs());
  const runs = data?.pages.flatMap((page) => page.items);

  const selected = id ? Number(id) : (live.run?.runId ?? runs?.[0]?.id);

  return (
    <>
      <PageHeader
        title="Runs"
        description="Each time the stores are scraped. Click a run for its details and log."
        actions={
          <Button variant="primary" icon={<IconPlay size={12} />} disabled={live.running || start.isPending} onClick={() => start.mutate(undefined)}>
            {live.running ? "Running…" : "Run now"}
          </Button>
        }
      />
      {error ? (
        <ErrorState error={error} />
      ) : isPending ? (
        <Skeleton className="h-96" />
      ) : !runs?.length && !live.run ? (
        <Panel>
          <Empty icon={<IconRuns />} title="No runs yet" body="Start one with the button above, or wait for the schedule." />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
          <Panel title="Recent runs" subtitle="Imported history isn't listed" bodyClassName="max-h-[70vh] overflow-y-auto">
            <ul>
              {runs?.map((run) => (
                <RunListItem key={run.id} run={run} active={run.id === selected} live={live.run?.runId === run.id && live.running ? live.run : undefined} />
              ))}
            </ul>
            {hasNextPage && (
              <button
                onClick={() => void fetchNextPage()}
                disabled={isFetchingNextPage}
                className="w-full border-t border-line-soft px-4 py-2.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-60"
              >
                {isFetchingNextPage ? "Loading…" : "Load older runs"}
              </button>
            )}
          </Panel>
          {selected !== undefined && <RunDetailPanel id={selected} />}
        </div>
      )}
    </>
  );
}

function RunListItem({ run, active, live }: { run: RunSummary; active: boolean; live?: LiveRun }) {
  const status = live ? "running" : run.status;
  const products = Object.values(live ? {} : run.stores).reduce((n, s) => n + s.products, 0);
  return (
    <li>
      <Link
        to={`/runs/${run.id}`}
        className={cx("flex items-center gap-3 border-b border-line-soft px-4 py-3 last:border-0", active ? "bg-raised shadow-[inset_2px_0_0_var(--color-accent)]" : "hover:bg-hover")}
      >
        <span className={cx("size-2 shrink-0 rounded-full", { ok: "bg-down", partial: "bg-warn", failed: "bg-up", running: "animate-pulse-dot bg-accent" }[status])} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px]">
            <span className="num text-faint">#{run.id}</span> {dateTime(run.startedAt)}
          </p>
          <p className="text-xs text-faint">
            {status === "running" ? "In progress" : `${products} products · ${run.changes} changes · ${run.alerts} alerts`}
          </p>
        </div>
        <span className="num text-xs text-faint">{duration(run.durationMs)}</span>
      </Link>
    </li>
  );
}

function RunDetailPanel({ id }: { id: number }) {
  const live = useLive();
  const isLive = live.run?.runId === id && live.running;
  const { data, error, isPending } = useQuery({ ...queries.run(id), enabled: !isLive });

  if (isLive && live.run) {
    const stats = Object.fromEntries(
      live.run.stores.map((s) => {
        const p = live.run!.progress[s]!;
        return [s, p.stats ?? { products: p.products, pages: p.pages, requests: 0, retries: 0, blocked: 0, durationMs: 0 }];
      }),
    );
    return <RunView title={`Run #${id}`} status="running" trigger={live.run.trigger} startedAt={live.run.startedAt} durationMs={null} stats={stats} done={new Set(live.run.stores.filter((s) => live.run!.progress[s]!.done))} log={live.run.log} live />;
  }
  if (error) return <ErrorState error={error} />;
  if (isPending || !data) return <Skeleton className="h-96" />;
  return <RunView title={`Run #${data.id}`} status={data.status} trigger={data.trigger} startedAt={data.startedAt} durationMs={data.durationMs} stats={data.stores} log={data.log} />;
}

function RunView(props: {
  title: string;
  status: RunSummary["status"];
  trigger: RunSummary["trigger"];
  startedAt: string;
  durationMs: number | null;
  stats: Record<string, StoreRunStats>;
  log: LogEntry[];
  done?: Set<string>;
  live?: boolean;
}) {
  const stores = useStores();
  // Same order as everywhere else (the configured store order), not the order stats were saved in.
  const order = stores.list.map((s) => s.id);
  const rows = Object.entries(props.stats).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));

  return (
    <div className="space-y-4">
      <Panel
        title={
          <span className="flex items-center gap-2">
            {props.title} <Badge tone={statusTone[props.status]}>{statusText[props.status]}</Badge>
          </span>
        }
        subtitle={`${triggerText[props.trigger]} · ${dateTime(props.startedAt)} · ${props.durationMs !== null ? duration(props.durationMs) : `started ${relative(props.startedAt)}`}`}
        bodyClassName="overflow-x-auto"
      >
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="text-left">
              {["Store", "Method", "Pages", "Requests", "Retries", "Blocked", "Products", "Time"].map((h, i) => (
                <th key={h} className={cx("label px-4 py-2 font-medium", i > 1 && "text-right")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, s]) => {
              const pending = props.live && !props.done?.has(id);
              return (
                <tr key={id} className="border-t border-line-soft align-top">
                  <td className="px-4 py-2.5">
                    <StoreName id={id} />
                    {s.error && <p className="mt-1 max-w-xs text-xs text-up">{s.error}</p>}
                  </td>
                  <td className="px-4 py-2.5 text-xs whitespace-nowrap text-muted">{stores.get(id)?.method ?? "–"}</td>
                  <Num value={s.pages} />
                  <Num value={pending ? null : s.requests} />
                  <Num value={pending ? null : s.retries} warn={s.retries > 0} />
                  <Num value={pending ? null : s.blocked} warn={s.blocked > 0} />
                  <Num value={s.products} />
                  <td className="num px-4 py-2.5 text-right text-muted">{pending ? <span className="animate-pulse-dot text-accent">running</span> : duration(s.durationMs)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      <LogPanel entries={props.log} follow={props.live} />
    </div>
  );
}

function Num({ value, warn }: { value: number | null; warn?: boolean }) {
  return <td className={cx("num px-4 py-2.5 text-right", value === null ? "text-faint" : warn ? "text-warn" : "text-muted")}>{value ?? "…"}</td>;
}

const levelClass = { debug: "text-faint", info: "text-muted", warn: "text-warn", error: "text-up" };

function LogPanel({ entries, follow }: { entries: LogEntry[]; follow?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // While a run is live, keep the newest line in view.
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [entries.length, follow]);

  return (
    <Panel title="Log" subtitle={`${entries.length} lines`}>
      <div ref={box} className="num max-h-[420px] overflow-y-auto bg-bg/60 px-4 py-3 text-xs leading-6">
        {entries.length === 0 && <p className="text-faint">No log for this run.</p>}
        {entries.map((e, i) => (
          <div key={i} className="flex gap-3 whitespace-pre-wrap">
            <span className="shrink-0 text-faint">{time(e.at, true)}</span>
            <span className={cx("w-11 shrink-0 uppercase", levelClass[e.level])}>{e.level}</span>
            {e.scope && <span className="shrink-0 text-faint">{e.scope}</span>}
            <span className={cx("min-w-0 [overflow-wrap:anywhere]", e.level === "error" ? "text-up" : e.level === "warn" ? "text-warn" : "text-fg/90")}>{e.message}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}
