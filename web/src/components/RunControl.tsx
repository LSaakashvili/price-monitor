import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ApiError, actions, queries } from "../lib/api";
import { duration, relative } from "../lib/format";
import { useLive } from "../lib/live";
import { useNow } from "../lib/hooks";
import { storeColor, useStores } from "../lib/stores";
import { toast } from "../lib/toast";
import { IconPlay } from "./icons";
import { Button, cx } from "./ui";

// "Run now" plus the live state of the current run: one bar per store that fills as
// pages come in. Lives at the bottom of the sidebar so it's visible from every screen.

export function useStartRun() {
  return useMutation({
    mutationFn: (stores?: string[]) => actions.startRun(stores),
    onError: (error) => toast(error instanceof ApiError && error.status === 409 ? "A run is already in progress" : "Couldn't start the run", { tone: "error" }),
  });
}

export function RunControl() {
  const live = useLive();
  const start = useStartRun();
  const stores = useStores();
  const { data: meta } = useQuery(queries.meta());
  const now = useNow(1000);

  if (live.running && live.run) {
    const run = live.run;
    return (
      <div className="rounded-xl border border-line bg-white/[0.03] p-3.5 shadow-[inset_0_1px_0_#ffffff0a]">
        <div className="mb-2.5 flex items-center gap-2 text-xs">
          <span className="size-1.5 animate-pulse-dot rounded-full bg-accent" />
          <Link to={`/runs/${run.runId}`} className="font-medium hover:underline">
            Scraping · run #{run.runId}
          </Link>
          <span className="num ml-auto text-faint">{duration(now - new Date(run.startedAt).getTime())}</span>
        </div>
        <div className="space-y-2">
          {run.stores.map((id) => {
            const p = run.progress[id]!;
            const failed = Boolean(p.stats?.error);
            return (
              <div key={id}>
                <div className="mb-1 flex justify-between text-2xs">
                  <span className="text-muted">{stores.name(id)}</span>
                  <span className={cx("num", failed ? "text-up" : "text-faint")}>{failed ? "failed" : `${p.products}`}</span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-line">
                  <div
                    className={cx("h-full rounded-full transition-all duration-500", !p.done && "animate-pulse-dot")}
                    style={{ width: p.done ? "100%" : `${Math.min(92, 12 + p.pages * 24)}%`, background: failed ? "var(--color-up)" : storeColor(id) }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-white/[0.03] p-3.5 shadow-[inset_0_1px_0_#ffffff0a]">
      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-2xs">
        <dt className="text-faint">Next run</dt>
        <dd className="num text-right text-muted">{meta?.nextRunAt ? relative(meta.nextRunAt, now) : "not scheduled"}</dd>
        <dt className="text-faint">Last run</dt>
        <dd className="num text-right text-muted">{relative(live.run?.finished?.at ?? meta?.lastRunAt, now)}</dd>
      </dl>
      <Button variant="primary" className="w-full" icon={<IconPlay size={12} />} disabled={start.isPending} onClick={() => start.mutate(undefined)}>
        Run now
      </Button>
    </div>
  );
}
