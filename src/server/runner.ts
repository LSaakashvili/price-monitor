import { Cron } from "croner";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import type { Logger } from "../log.js";
import type { Notifier } from "../notify.js";
import { type RunEvent, runScrape } from "../pipeline.js";
import { getSettings } from "../settings.js";
import { findStores } from "../stores/index.js";

// Owns scrape runs inside the server process:
//  - only one run at a time, whether started by the schedule or from the dashboard,
//  - the cron schedule, which can be changed while the server runs,
//  - a live event stream; a listener joining mid-run first gets the events so far.

type Listener = (event: RunEvent) => void;

// Enough to replay a run's progress to a late listener without unbounded memory.
const MAX_REPLAY = 2000;

export class Runner {
  private current: { runId: number; events: RunEvent[] } | undefined;
  private busy = false;
  private readonly listeners = new Set<Listener>();
  private job: Cron | undefined;

  constructor(private readonly deps: { db: Database; config: Config; log: Logger; notifier: Notifier }) {}

  get runningId() {
    return this.busy ? (this.current?.runId ?? null) : null;
  }

  /**
   * Starts a run in the background and resolves with its id once it has started,
   * or with null if another run is already going.
   */
  start(trigger: "manual" | "schedule", storeIds?: string[]): Promise<number | null> {
    if (this.busy) return Promise.resolve(null);
    this.busy = true;

    return new Promise((resolve, reject) => {
      const run = async () => {
        const settings = await getSettings(this.deps.db, this.deps.config);
        const stores = findStores(storeIds?.length ? storeIds : settings.stores);
        await runScrape({ ...this.deps, onEvent: (event) => this.publish(event, resolve) }, stores, { trigger });
      };
      run()
        .catch((error) => {
          this.deps.log.error("Run failed", error);
          reject(error instanceof Error ? error : new Error(String(error)));
        })
        .finally(() => {
          this.busy = false;
        });
    });
  }

  /** Receives every event from now on, after a replay of the current run's events. */
  subscribe(listener: Listener) {
    if (this.busy && this.current) for (const event of this.current.events) listener(event);
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** (Re)starts the cron schedule. */
  schedule(expression: string) {
    this.job?.stop();
    this.job = new Cron(expression, { protect: true }, () => {
      void this.start("schedule").catch(() => {});
    });
    this.deps.log.info(`Schedule "${expression}", next run ${this.job.nextRun()?.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) ?? "never"}`);
  }

  nextRuns(count: number) {
    return (this.job?.nextRuns(count) ?? []).map((d) => d.toISOString());
  }

  stop() {
    this.job?.stop();
    this.listeners.clear();
  }

  private publish(event: RunEvent, onStart: (runId: number) => void) {
    if (event.type === "run:start") {
      this.current = { runId: event.runId, events: [] };
      onStart(event.runId);
    }
    if (this.current && this.current.events.length < MAX_REPLAY) this.current.events.push(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.deps.log.warn("A live listener failed", error);
      }
    }
  }
}
