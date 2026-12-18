import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { ProductSummary } from "../../../src/shared/api";
import { Sparkline } from "../components/charts/Sparkline";
import { IconSearch } from "../components/icons";
import { WatchStar } from "../components/WatchButton";
import { Delta, Empty, ErrorState, Gap, PageHeader, Panel, Segmented, Select, Skeleton, StoreDot, cx } from "../components/ui";
import { queries } from "../lib/api";
import { money, plural } from "../lib/format";
import { useStores } from "../lib/stores";

// Every product with every store's offer side by side. All filtering happens in the
// browser on one cached list, so it's instant; the filters live in the URL so a view
// like "undercut laptops" can be bookmarked or shared.

type Status = "all" | "undercut" | "cheapest" | "watched" | "drops" | "unavailable";
type Sort = "gap" | "change" | "price" | "spread" | "title";

const statusTests: Record<Exclude<Status, "all">, (p: ProductSummary) => boolean> = {
  undercut: (p) => (p.gapPercent ?? 0) > 0,
  cheapest: (p) => p.position === "cheapest",
  watched: (p) => p.watched,
  drops: (p) => (p.change7d ?? 0) < 0,
  unavailable: (p) => Boolean(p.home && !p.home.inStock),
};

const nullsLast = (v: number | null | undefined, dir: number) => (v == null ? Number.POSITIVE_INFINITY : v * dir);
const sorters: Record<Sort, (a: ProductSummary, b: ProductSummary) => number> = {
  gap: (a, b) => nullsLast(a.gapPercent, -1) - nullsLast(b.gapPercent, -1),
  change: (a, b) => nullsLast(a.change7d, 1) - nullsLast(b.change7d, 1),
  price: (a, b) => nullsLast(a.best?.priceCents, -1) - nullsLast(b.best?.priceCents, -1),
  spread: (a, b) => nullsLast(a.spreadPercent, -1) - nullsLast(b.spreadPercent, -1),
  title: (a, b) => a.title.localeCompare(b.title),
};

export function Products() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const stores = useStores();
  const { data, error, isPending } = useQuery(queries.products({}));
  const { data: meta } = useQuery(queries.meta());

  const q = params.get("q") ?? "";
  // URLs get shared and edited by hand: anything unrecognised falls back to the default view.
  const statusParam = params.get("status");
  const status: Status = statusParam && statusParam in statusTests ? (statusParam as Status) : "all";
  const category = params.get("category") ?? "";
  const store = params.get("store") ?? "";
  const sortParam = params.get("sort");
  const sort: Sort = sortParam && sortParam in sorters ? (sortParam as Sort) : stores.home ? "gap" : "title";

  const update = (key: string, value: string) =>
    setParams(
      (p) => {
        if (value && !(key === "status" && value === "all")) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  const all = data ?? [];
  const base = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter(
      (p) =>
        (!needle || [p.title, p.brand ?? "", p.gtin ?? ""].some((s) => s.toLowerCase().includes(needle))) &&
        (!category || p.category === category) &&
        (!store || p.offers.some((o) => o.store === store)),
    );
  }, [all, q, category, store]);

  const rows = useMemo(() => {
    const filtered = status === "all" ? base : base.filter(statusTests[status]);
    return [...filtered].sort((a, b) => sorters[sort](a, b) || a.title.localeCompare(b.title));
  }, [base, status, sort]);

  const countOf = (s: Exclude<Status, "all">) => base.filter(statusTests[s]).length;
  const home = stores.home;
  const statusOptions: { value: Status; label: string; count?: number }[] = [
    { value: "all", label: "All", count: base.length },
    ...(home
      ? [
          { value: "undercut" as const, label: "Undercut", count: countOf("undercut") },
          { value: "cheapest" as const, label: "You're cheapest", count: countOf("cheapest") },
        ]
      : []),
    { value: "drops", label: "Dropping", count: countOf("drops") },
    { value: "watched", label: "Watched", count: countOf("watched") },
    ...(home ? [{ value: "unavailable" as const, label: "You're out of stock", count: countOf("unavailable") }] : []),
  ];

  const listingCount = all.reduce((n, p) => n + p.offers.length, 0);

  return (
    <>
      <PageHeader title="Products" description={data ? `${plural(all.length, "product")} · ${plural(listingCount, "listing")} across ${plural(stores.enabled.length, "store")}` : "Loading…"} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex h-8 w-full items-center gap-2 rounded-md border border-line bg-panel px-3 focus-within:border-accent sm:w-64">
          <IconSearch size={14} className="text-faint" />
          <input value={q} onChange={(e) => update("q", e.target.value)} placeholder="Name, brand or barcode" className="w-full bg-transparent text-[13px] outline-none placeholder:text-faint" />
        </label>
        <Select value={category} onChange={(e) => update("category", e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {meta?.categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        <Select value={store} onChange={(e) => update("store", e.target.value)} aria-label="Store">
          <option value="">All stores</option>
          {stores.enabled.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <div className="ml-auto">
          <Select value={sort} onChange={(e) => update("sort", e.target.value)} aria-label="Sort">
            {home && <option value="gap">Sort: biggest gap</option>}
            <option value="change">Sort: biggest drop (7d)</option>
            <option value="spread">Sort: widest price spread</option>
            <option value="price">Sort: price, high to low</option>
            <option value="title">Sort: name</option>
          </Select>
        </div>
      </div>

      <div className="mb-4 overflow-x-auto">
        <Segmented value={status} onChange={(v) => update("status", v)} options={statusOptions} />
      </div>

      <Panel bodyClassName="overflow-x-auto">
        {error ? (
          <ErrorState error={error} />
        ) : isPending ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <Empty title="No products match" body="Try another filter or clear the search." />
        ) : (
          <table className="w-full min-w-[980px] text-[13px]">
            <thead>
              <tr className="border-b border-line-soft text-left">
                <th className="w-10" />
                <Th>Product</Th>
                {home && <Th right>Your price</Th>}
                <Th right>{home ? "Cheapest rival" : "Best price"}</Th>
                {home && <Th right>Gap</Th>}
                <Th>Offers</Th>
                <Th right>7 days</Th>
                <Th>30-day best price</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const rival = p.offers.find((o) => o.inStock && o.store !== home);
                return (
                  <tr key={p.key} onClick={() => navigate(`/products/${encodeURIComponent(p.key)}`)} className="cursor-pointer border-b border-line-soft last:border-0 hover:bg-hover">
                    <td className="pl-2">
                      <WatchStar product={p} />
                    </td>
                    <td className="py-2.5 pr-4">
                      <p className="w-[260px] truncate font-medium xl:w-[320px]" title={p.title}>
                        {p.title}
                      </p>
                      <p className="mt-0.5 w-[260px] truncate text-xs text-faint xl:w-[320px]">
                        {p.category}
                        {p.category && p.gtin && " · "}
                        {p.gtin && <span className="num">{p.gtin}</span>}
                      </p>
                    </td>
                    {home && (
                      <td className="num px-4 text-right whitespace-nowrap">
                        {p.home ? <span className={cx(!p.home.inStock && "text-faint line-through")}>{money(p.home.priceCents, p.currency, { compact: true })}</span> : <span className="text-faint">–</span>}
                      </td>
                    )}
                    <td className="px-4 text-right whitespace-nowrap">
                      {(home ? rival : p.best) ? (
                        <span className="inline-flex items-center gap-1.5">
                          <StoreDot store={(home ? rival : p.best)!.store} size={6} />
                          <span className="num">{money((home ? rival : p.best)!.priceCents, p.currency, { compact: true })}</span>
                        </span>
                      ) : (
                        <span className="text-faint">–</span>
                      )}
                    </td>
                    {home && (
                      <td className="px-4 text-right whitespace-nowrap">
                        <Gap value={p.gapPercent} />
                      </td>
                    )}
                    <td className="px-4">
                      <Offers product={p} />
                    </td>
                    <td className="px-4 text-right">
                      <Delta value={p.change7d} />
                    </td>
                    <td className="px-4">
                      <Sparkline values={p.trend} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
      {rows.length > 0 && <p className="mt-3 text-xs text-faint">Showing {plural(rows.length, "product")}</p>}
    </>
  );
}

function Th({ children, right }: { children: ReactNode; right?: boolean }) {
  return <th className={cx("label px-4 py-2.5 font-medium whitespace-nowrap", right && "text-right")}>{children}</th>;
}

/** Every store's price as a compact strip; the cheapest in-stock offer is highlighted. */
function Offers({ product }: { product: ProductSummary }) {
  const stores = useStores();
  const order = stores.enabled.map((s) => s.id);
  const offers = [...product.offers].sort((a, b) => order.indexOf(a.store) - order.indexOf(b.store));
  return (
    <div className="flex gap-1">
      {offers.map((o) => {
        const best = o.listingId === product.best?.listingId;
        return (
          <span
            key={o.listingId}
            title={`${stores.name(o.store)}${o.inStock ? "" : " · out of stock"}`}
            className={cx(
              "num inline-flex h-6 items-center gap-1.5 rounded border px-1.5 text-2xs whitespace-nowrap",
              best ? "border-down/40 bg-down-soft text-fg" : "border-line-soft text-muted",
              !o.inStock && "line-through opacity-50",
            )}
          >
            <StoreDot store={o.store} size={6} />
            {money(o.priceCents, product.currency, { compact: true })}
          </span>
        );
      })}
    </div>
  );
}
