// A small console logger: timestamp, level and an optional scope such as a store id.
// Extra sinks receive every entry as well, which is how a scrape run's log ends up in
// the database and streams live to the dashboard.

import type { LogEntry, LogLevel as Level } from "./shared/api.js";

export type { LogEntry };

export type LogSink = (entry: LogEntry) => void;

const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = order[(process.env.LOG_LEVEL as Level) ?? "info"] ?? order.info;

export type Logger = Record<Level, (message: string, extra?: unknown) => void> & {
  child: (scope: string) => Logger;
  /** A logger that also sends entries to `sink`. */
  withSink: (sink: LogSink) => Logger;
};

export function createLogger(scope?: string, sinks: LogSink[] = []): Logger {
  const write = (level: Level) => (message: string, extra?: unknown) => {
    if (order[level] < threshold) return;
    const text = extra === undefined ? message : `${message} ${formatExtra(extra)}`;
    const entry: LogEntry = { at: new Date().toISOString(), level, scope, message: text };

    const prefix = `${clock()} ${level.toUpperCase().padEnd(5)}${scope ? ` [${scope}]` : ""}`;
    (level === "error" || level === "warn" ? console.error : console.log)(`${prefix} ${text}`);
    for (const sink of sinks) sink(entry);
  };
  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    child: (child) => createLogger(scope ? `${scope}:${child}` : child, sinks),
    withSink: (sink) => createLogger(scope, [...sinks, sink]),
  };
}

/** Local wall-clock time (HH:MM:SS) for console lines; stored entries keep UTC ISO timestamps. */
const clock = () => new Date().toLocaleTimeString("en-GB", { hour12: false });

function formatExtra(extra: unknown) {
  if (extra instanceof Error) return extra.message;
  if (typeof extra === "string") return extra;
  return JSON.stringify(extra);
}

export const log = createLogger();
