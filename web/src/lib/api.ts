import { QueryClient, infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  AlertKind,
  AlertPage,
  Meta,
  Overview,
  ProductDetail,
  Page,
  ProductSummary,
  RunDetail,
  RunSummary,
  Settings,
  SettingsResponse,
  StoreHealth,
} from "../../../src/shared/api";

// Talking to the server. Every GET has a query definition here (key + fetcher), so
// screens share cached data and a finished run can refresh everything in one call.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { "content-type": "application/json", ...init.headers } : init?.headers,
  });
  const body = res.headers.get("content-type")?.includes("json") ? await res.json() : undefined;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`, body?.issues);
  return body as T;
}

const get = <T>(path: string) => request<T>(path);
const send = <T>(method: string, path: string, body?: unknown) => request<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export type ProductQuery = {
  q?: string;
  category?: string;
  store?: string;
  status?: "undercut" | "cheapest" | "watched" | "drops" | "unavailable";
  sort?: "gap" | "change" | "price" | "spread" | "title";
};

const qs = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]])));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const queries = {
  meta: () => queryOptions({ queryKey: ["meta"], queryFn: () => get<Meta>("/meta"), refetchInterval: 60_000 }),
  overview: () => queryOptions({ queryKey: ["overview"], queryFn: () => get<Overview>("/overview") }),
  products: (query: ProductQuery) => queryOptions({ queryKey: ["products", query], queryFn: () => get<ProductSummary[]>(`/products${qs(query)}`) }),
  product: (key: string) => queryOptions({ queryKey: ["product", key], queryFn: () => get<ProductDetail>(`/products/${encodeURIComponent(key)}`) }),
  // Lists that grow without limit are paged: newest first, "load older" fetches the next page.
  alerts: (kind?: AlertKind) =>
    infiniteQueryOptions({
      queryKey: ["alerts", kind ?? "all"],
      queryFn: ({ pageParam }) => get<AlertPage>(`/alerts${qs({ kind, before: pageParam, limit: 50 })}`),
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (last) => last.nextBefore ?? undefined,
    }),
  runs: () =>
    infiniteQueryOptions({
      queryKey: ["runs"],
      queryFn: ({ pageParam }) => get<Page<RunSummary>>(`/runs${qs({ before: pageParam, limit: 30 })}`),
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (last) => last.nextBefore ?? undefined,
    }),
  run: (id: number) => queryOptions({ queryKey: ["run", id], queryFn: () => get<RunDetail>(`/runs/${id}`) }),
  stores: () => queryOptions({ queryKey: ["stores"], queryFn: () => get<StoreHealth[]>("/stores") }),
  settings: () => queryOptions({ queryKey: ["settings"], queryFn: () => get<SettingsResponse>("/settings") }),
};

export const actions = {
  startRun: (stores?: string[]) => send<{ runId: number }>("POST", "/runs", stores ? { stores } : {}),
  watch: (key: string, targetCents: number | null) => send<{ ok: true }>("PUT", `/products/${encodeURIComponent(key)}/watch`, { targetCents }),
  unwatch: (key: string) => send<{ ok: true }>("DELETE", `/products/${encodeURIComponent(key)}/watch`),
  saveSettings: (patch: Partial<Settings>) => send<SettingsResponse>("PUT", "/settings", patch),
  testNotification: () => send<{ channel: string }>("POST", "/settings/test-notification"),
  importDemoHistory: () => send<{ ok: true }>("POST", "/demo/history"),
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2,
      refetchOnWindowFocus: false,
    },
  },
});
