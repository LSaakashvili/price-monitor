import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useReducer } from "react";
import type { LiveEvent, LogEntry, RunSummary, StoreRunStats } from "../../../src/shared/api";
import { plural } from "./format";
import { toast } from "./toast";

// Follows scrape runs as they happen, over one server-sent-events connection shared by
// the whole app. The sidebar, the Runs page and the "Run now" button all read from here.
// When a run finishes, every cached query is refreshed so all screens show new prices.

export type StoreProgress = { pages: number; products: number; done: boolean; stats?: StoreRunStats };

export type LiveRun = {
  runId: number;
  trigger: RunSummary["trigger"];
  startedAt: string;
  stores: string[];
  progress: Record<string, StoreProgress>;
  log: LogEntry[];
  finished?: { status: RunSummary["status"]; changes: number; alerts: number; at: string };
};

type State = { run: LiveRun | null; connected: boolean };
type Action = LiveEvent | { type: "connected"; value: boolean };

// The UI only needs the tail of a long log; the full log is saved with the run.
const MAX_LOG = 400;

function reducer(state: State, event: Action): State {
  if (event.type === "connected") return { ...state, connected: event.value };
  if (event.type === "run:start") {
    const progress = Object.fromEntries(event.stores.map((s) => [s, { pages: 0, products: 0, done: false }]));
    return { ...state, run: { runId: event.runId, trigger: event.trigger, startedAt: event.at, stores: event.stores, progress, log: [] } };
  }

  const run = state.run;
  if (!run || run.runId !== event.runId) return state;
  switch (event.type) {
    case "store:progress":
      return { ...state, run: { ...run, progress: { ...run.progress, [event.store]: { ...run.progress[event.store]!, pages: event.pages, products: event.products } } } };
    case "store:done":
      return { ...state, run: { ...run, progress: { ...run.progress, [event.store]: { ...run.progress[event.store]!, done: true, stats: event.stats } } } };
    case "log":
      return { ...state, run: { ...run, log: [...run.log.slice(-(MAX_LOG - 1)), event.entry] } };
    case "run:done":
      return { ...state, run: { ...run, finished: { status: event.status, changes: event.changes, alerts: event.alerts, at: event.at } } };
  }
}

const LiveContext = createContext<State & { running: boolean }>({ run: null, connected: false, running: false });

export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { run: null, connected: false });
  const queryClient = useQueryClient();

  useEffect(() => {
    // EventSource reconnects by itself after network errors or a server restart.
    const source = new EventSource("/api/runs/live");
    source.onopen = () => dispatch({ type: "connected", value: true });
    source.onerror = () => dispatch({ type: "connected", value: false });
    source.onmessage = (message) => {
      const event = JSON.parse(message.data) as LiveEvent;
      dispatch(event);
      if (event.type === "run:start") void queryClient.invalidateQueries({ queryKey: ["runs"] });
      if (event.type === "run:done") {
        void queryClient.invalidateQueries();
        const ok = event.status === "ok";
        toast(ok ? `Run #${event.runId} finished` : `Run #${event.runId} ${event.status === "partial" ? "partly failed" : "failed"}`, {
          body: `${plural(event.changes, "price change")} · ${plural(event.alerts, "alert")}`,
          tone: ok ? "success" : "error",
        });
      }
    };
    return () => source.close();
  }, [queryClient]);

  const running = Boolean(state.run && !state.run.finished);
  return <LiveContext.Provider value={{ ...state, running }}>{children}</LiveContext.Provider>;
}

export const useLive = () => useContext(LiveContext);
