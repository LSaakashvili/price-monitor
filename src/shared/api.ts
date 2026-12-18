// The JSON shapes the server sends and the web app reads. Self-contained on purpose: the
// web app imports this file, and it must not drag any server code into the browser.
// Money is always integer cents; dates are ISO strings.

export const alertKinds = ["price_drop", "back_in_stock", "target_reached", "undercut"] as const;
export type AlertKind = (typeof alertKinds)[number];

/** Extra facts an alert needs to explain itself, depending on its kind. */
export type AlertDetail = {
  /** undercut: the home store's price that was beaten. */
  homeStore?: string;
  homeCents?: number;
  /** target_reached: the target that was hit. */
  targetCents?: number;
};

export type StoreRunStats = {
  products: number;
  pages: number;
  requests: number;
  retries: number;
  blocked: number;
  durationMs: number;
  error?: string;
};

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogEntry = {
  at: string;
  level: LogLevel;
  scope?: string;
  message: string;
};

/** Settings editable from the dashboard (validated by settingsSchema on the server). */
export type Settings = {
  schedule: string;
  alertMinDropPercent: number;
  alertBackInStock: boolean;
  alertUndercut: boolean;
  homeStore: string | null;
  stores: string[];
};

export type StoreInfo = {
  id: string;
  name: string;
  engine: "http" | "browser";
  method: string;
  homepage: string;
  /** Included in runs. */
  enabled: boolean;
  isHome: boolean;
};

export type Offer = {
  listingId: number;
  store: string;
  priceCents: number;
  inStock: boolean;
  url: string;
  checkedAt: string;
};

/** "Your" store's rank among the stores that have the item in stock. */
export type Position = "cheapest" | "middle" | "priciest" | "only";

/** One item, with its offers from every store that sells it. */
export type ProductSummary = {
  key: string;
  title: string;
  brand: string | null;
  category: string | null;
  gtin: string | null;
  currency: string;
  /** Cheapest first; out-of-stock offers last. */
  offers: Offer[];
  /** The cheapest offer that can actually be bought. */
  best: Offer | null;
  /** The home store's offer, when there is a home store and it sells the item. */
  home: Offer | null;
  /** Home price against the cheapest in-stock competitor, in percent. Positive = home is dearer. */
  gapPercent: number | null;
  position: Position | null;
  /** Difference between the dearest and cheapest in-stock offer, in percent of the cheapest. */
  spreadPercent: number | null;
  /** Change of the best price over the last 7 days, in percent. */
  change7d: number | null;
  /** Best price per day over the last 30 days, oldest first; null for days with no stock anywhere. */
  trend: (number | null)[];
  watched: boolean;
  targetCents: number | null;
};

export type PricePoint = { at: string; priceCents: number; inStock: boolean };

export type ProductDetail = ProductSummary & {
  series: { store: string; points: PricePoint[] }[];
  stats: {
    lowest: { priceCents: number; store: string; at: string } | null;
    highest: { priceCents: number; store: string; at: string } | null;
    /** Average best price over the last 30 days. */
    avg30: number | null;
    /** Standard deviation of the best price over 30 days, in percent of its mean. */
    volatility: number | null;
    trackedSince: string | null;
    snapshots: number;
  };
  alerts: AlertItem[];
};

export type AlertItem = {
  id: number;
  kind: AlertKind;
  createdAt: string;
  productKey: string;
  title: string;
  store: string;
  currency: string;
  beforeCents: number;
  afterCents: number;
  percent: number;
  detail: AlertDetail;
  delivered: string | null;
};

/** One page of a newest-first list. Pass `nextBefore` back as `before` for the next page. */
export type Page<T> = {
  items: T[];
  /** Null on the last page. */
  nextBefore: number | null;
};

export type AlertPage = Page<AlertItem> & {
  /** All alerts ever raised, per kind (not just the ones on this page). */
  counts: Record<AlertKind, number>;
};

export type RunSummary = {
  id: number;
  trigger: "manual" | "schedule" | "cli" | "seed";
  status: "running" | "ok" | "partial" | "failed";
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  stores: Record<string, StoreRunStats>;
  changes: number;
  alerts: number;
};

export type RunDetail = RunSummary & { log: LogEntry[] };

export type StoreHealth = {
  store: StoreInfo;
  listings: number;
  inStockShare: number | null;
  /** Most recent live runs (not imported history), newest first. */
  recent: { runId: number; at: string; ok: boolean; products: number; durationMs: number; error?: string }[];
  successRate: number | null;
  avgDurationMs: number | null;
};

export type Mover = {
  key: string;
  title: string;
  store: string;
  currency: string;
  beforeCents: number;
  afterCents: number;
  percent: number;
};

export type IndexPoint = { day: string; values: Record<string, number> };

export type Overview = {
  homeStore: string | null;
  currency: string;
  kpis: {
    products: number;
    listings: number;
    stores: number;
    /** Share of comparable products where the home store is the cheapest. */
    cheapestShare: number | null;
    /** Average gap between the home price and the cheapest competitor, in percent. */
    avgGap: number | null;
    undercut: number;
    alerts24h: number;
  };
  position: Record<Position, number> | null;
  /** Price level of each store per day; 100 = the market average for the same products. */
  index: IndexPoint[];
  undercut: ProductSummary[];
  /** How many products each competitor is currently the one undercutting you on. */
  undercutBy: Record<string, number>;
  movers: Mover[];
  alerts: AlertItem[];
  health: StoreHealth[];
  lastRun: RunSummary | null;
};

export type Meta = {
  stores: StoreInfo[];
  homeStore: string | null;
  categories: string[];
  running: number | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  alerts24h: number;
  empty: boolean;
};

export type SettingsResponse = {
  settings: Settings;
  telegram: boolean;
  proxies: number;
  nextRuns: string[];
  stores: StoreInfo[];
};

/** Server-sent events on /api/runs/live. */
export type LiveEvent =
  | { type: "run:start"; runId: number; trigger: RunSummary["trigger"]; stores: string[]; at: string }
  | { type: "store:progress"; runId: number; store: string; pages: number; products: number }
  | { type: "store:done"; runId: number; store: string; stats: StoreRunStats }
  | { type: "log"; runId: number; entry: LogEntry }
  | { type: "run:done"; runId: number; status: RunSummary["status"]; changes: number; alerts: number; at: string };
