import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StoreHealth } from "../../../src/shared/api";
import { useStartRun } from "../components/RunControl";
import { IconCode, IconExternal, IconGlobe, IconPlay, IconWarning } from "../components/icons";
import { Badge, Button, ErrorState, PageHeader, Panel, Skeleton, StoreName, Switch, cx } from "../components/ui";
import { ApiError, actions, queries } from "../lib/api";
import { duration, relative, share } from "../lib/format";
import { useLive } from "../lib/live";
import { toast } from "../lib/toast";

// The stores being scraped, how each one is read, and how reliably it has worked lately.

/** What each scraping method means, in plain words. */
const methodNotes: Record<string, string> = {
  "HTML · CSS selectors": "Downloads the page and reads prices from its HTML. Fast and light; the first thing to try on any site.",
  "JSON-LD structured data": "Reads the schema.org product data shops publish for search engines. Exact prices and barcodes, and it survives redesigns.",
  "Headless browser · API capture": "Runs the page in a real browser and records the private API it calls. For JavaScript-only shops that block plain requests.",
  "Headless browser · DOM": "Runs the page in a real browser and reads the rendered product cards.",
};

export function Stores() {
  const { data, error, isPending } = useQuery(queries.stores());
  const { data: settings } = useQuery(queries.settings());
  const queryClient = useQueryClient();

  const toggle = useMutation({
    mutationFn: (next: string[]) => actions.saveSettings({ stores: next }),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (e) => toast(e instanceof ApiError && e.issues[0] ? e.issues[0].message : "Couldn't save", { tone: "error" }),
  });

  const setEnabled = (id: string, on: boolean) => {
    const current = settings?.settings.stores ?? [];
    toggle.mutate(on ? [...current, id] : current.filter((s) => s !== id));
  };

  const enabled = data?.filter((h) => h.store.enabled) ?? [];
  const available = data?.filter((h) => !h.store.enabled) ?? [];

  return (
    <>
      <PageHeader title="Stores" description="Where prices come from. Each store is read the way that suits its site best." />
      {error ? (
        <ErrorState error={error} />
      ) : isPending ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-80" />
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {enabled.map((h) => (
              <StoreCard key={h.store.id} health={h} onToggle={(on) => setEnabled(h.store.id, on)} />
            ))}
          </div>
          {available.length > 0 && (
            <section>
              <h2 className="label mb-3">Also available</h2>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                {available.map((h) => (
                  <StoreCard key={h.store.id} health={h} onToggle={(on) => setEnabled(h.store.id, on)} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}

function StoreCard({ health, onToggle }: { health: StoreHealth; onToggle: (on: boolean) => void }) {
  const { store } = health;
  const start = useStartRun();
  const { running } = useLive();
  const lastError = health.recent.find((r) => !r.ok);
  const last = health.recent[0];

  return (
    <Panel
      className={cx(!store.enabled && "opacity-70")}
      title={<StoreName id={store.id} className="text-[13px]" />}
      subtitle={
        <a href={store.homepage} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-muted">
          {store.homepage.replace(/^https?:\/\//, "")} <IconExternal size={11} />
        </a>
      }
      actions={<Switch checked={store.enabled} onChange={onToggle} label={`Scrape ${store.name}`} />}
    >
      <div className="space-y-4 p-4">
        <div className="flex gap-3 rounded-md border border-line-soft bg-bg/50 p-3">
          <span className="mt-0.5 text-muted">{store.engine === "browser" ? <IconGlobe /> : <IconCode />}</span>
          <div>
            <p className="text-xs font-medium">{store.method}</p>
            <p className="mt-0.5 text-xs text-muted">{methodNotes[store.method] ?? ""}</p>
          </div>
        </div>

        <dl className="grid grid-cols-4 gap-2 text-xs">
          <Metric label="Products" value={String(health.listings)} />
          <Metric label="In stock" value={share(health.inStockShare)} />
          <Metric label="Success" value={share(health.successRate)} />
          <Metric label="Avg. time" value={duration(health.avgDurationMs)} />
        </dl>

        <div>
          <p className="mb-1.5 flex justify-between text-2xs text-faint">
            <span>Recent runs</span>
            <span>{last ? `latest ${relative(last.at)}` : "never run live"}</span>
          </p>
          <div className="flex gap-0.5">
            {Array.from({ length: 20 }, (_, i) => health.recent[19 - i]).map((r, i) => (
              <span
                key={i}
                title={r ? `${relative(r.at)} · ${r.ok ? `${r.products} products in ${duration(r.durationMs)}` : r.error}` : "No run"}
                className={cx("h-6 flex-1 rounded-[2px]", !r ? "bg-line-soft" : r.ok ? "bg-down/70" : "bg-up")}
              />
            ))}
          </div>
        </div>

        {lastError && (
          <div className="flex gap-2 rounded-md bg-up-soft p-2.5 text-xs text-up">
            <IconWarning size={14} className="mt-px shrink-0" />
            <span>
              {relative(lastError.at)}: {lastError.error}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button size="sm" icon={<IconPlay size={11} />} disabled={running || start.isPending} onClick={() => start.mutate([store.id])}>
            Scrape only this store
          </Button>
          {store.isHome && <Badge tone="accent">Your store</Badge>}
        </div>
      </div>
    </Panel>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line-soft px-2.5 py-2">
      <dt className="text-2xs text-faint">{label}</dt>
      <dd className="num mt-0.5 text-[13px]">{value}</dd>
    </div>
  );
}
