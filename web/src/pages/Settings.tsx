import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import type { Settings as SettingsValues } from "../../../src/shared/api";
import { IconCheck, IconSend } from "../components/icons";
import { Badge, Button, ErrorState, PageHeader, Panel, Select, Skeleton, StoreDot, Switch, cx } from "../components/ui";
import { ApiError, actions, queries } from "../lib/api";
import { dateTime, relative } from "../lib/format";
import { toast } from "../lib/toast";

// Everything that can change while the monitor runs. Edits stay local until saved; the
// server validates them (a bad cron expression is caught there, not trusted here).

const presets = [
  { cron: "0 * * * *", label: "Every hour" },
  { cron: "0 */6 * * *", label: "Every 6 hours" },
  { cron: "0 8,20 * * *", label: "Twice a day" },
  { cron: "0 8 * * *", label: "Daily at 08:00" },
];

export function Settings() {
  const { data, error, isPending } = useQuery(queries.settings());
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<SettingsValues | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (data) setDraft(data.settings);
  }, [data]);

  const save = useMutation({
    mutationFn: (values: SettingsValues) => actions.saveSettings(values),
    onSuccess: (response) => {
      queryClient.setQueryData(queries.settings().queryKey, response);
      void queryClient.invalidateQueries();
      setErrors({});
      toast("Settings saved", { tone: "success" });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length) setErrors(Object.fromEntries(error.issues.map((i) => [i.path, i.message])));
      toast("Couldn't save settings", { body: error.message, tone: "error" });
    },
  });

  const test = useMutation({
    mutationFn: actions.testNotification,
    onSuccess: ({ channel }) => toast(channel === "telegram" ? "Test message sent to Telegram" : "Telegram isn't set up: the test went to the server log", { tone: "success" }),
    onError: (error) => toast("Test failed", { body: error.message, tone: "error" }),
  });

  if (error) return <ErrorState error={error} />;
  if (isPending || !data || !draft) return <Skeleton className="h-[600px]" />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings);
  const set = <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => {
    setDraft({ ...draft, [key]: value });
    // A server error is about the value that was sent; once it is edited, the message is stale.
    if (errors[key]) setErrors(({ [key]: _, ...rest }) => rest);
  };
  const enabledStores = data.stores.filter((s) => draft.stores.includes(s.id));

  const toggleStore = (id: string, on: boolean) => {
    // Keep the configured order rather than the order of clicks.
    const stores = data.stores.map((s) => s.id).filter((s) => (s === id ? on : draft.stores.includes(s)));
    // Dropping the home store from runs would leave nothing to compare against.
    const homeStore = !on && draft.homeStore === id ? null : draft.homeStore;
    setDraft({ ...draft, stores, homeStore });
    setErrors(({ stores: _, homeStore: __, ...rest }) => rest);
  };

  return (
    <>
      <PageHeader title="Settings" description="Changes apply immediately after saving; no restart needed." />
      <div className="max-w-3xl space-y-4 pb-20">
        <Section title="Schedule" description="When stores are scraped automatically. Server time.">
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p.cron}
                onClick={() => set("schedule", p.cron)}
                className={cx("h-8 rounded-md border px-3 text-xs transition-colors", draft.schedule === p.cron ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:text-fg")}
              >
                {p.label}
              </button>
            ))}
          </div>
          <Field label="Cron expression" error={errors.schedule} hint="minute hour day month weekday">
            <input
              value={draft.schedule}
              onChange={(e) => set("schedule", e.target.value)}
              className="num h-8 w-56 rounded-md border border-line bg-bg px-3 text-[13px] outline-none focus:border-accent"
            />
          </Field>
          {!dirty && data.nextRuns.length > 0 && (
            <div className="text-xs text-muted">
              <p className="label mb-1.5">Next runs</p>
              <ul className="num space-y-0.5">
                {data.nextRuns.map((r) => (
                  <li key={r}>
                    {dateTime(r)} <span className="text-faint">· {relative(r)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section title="Your store" description="The store compared against the others. Undercut alerts and the price position are based on it.">
          <Field label="Home store" error={errors.homeStore}>
            <Select value={draft.homeStore ?? ""} onChange={(e) => set("homeStore", e.target.value || null)}>
              <option value="">None: just track prices</option>
              {enabledStores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        </Section>

        <Section title="Stores" description="Which stores are scraped, on schedule and with Run now.">
          {data.stores.map((s) => {
            const on = draft.stores.includes(s.id);
            return (
              <Row
                key={s.id}
                label={
                  <span className="flex items-center gap-2">
                    <StoreDot store={s.id} />
                    {s.name}
                    {s.id === draft.homeStore && <span className="text-2xs font-normal text-faint">(you)</span>}
                  </span>
                }
                description={
                  <>
                    {s.method} ·{" "}
                    <a href={s.homepage} target="_blank" rel="noreferrer" className="num hover:text-fg">
                      {s.homepage.replace(/^https?:\/\//, "")}
                    </a>
                  </>
                }
              >
                <Switch
                  checked={on}
                  // At least one store has to stay on; the server rejects an empty list anyway.
                  disabled={on && draft.stores.length === 1}
                  onChange={(value) => toggleStore(s.id, value)}
                  label={`Scrape ${s.name}`}
                />
              </Row>
            );
          })}
          {errors.stores && <p className="text-xs text-up">{errors.stores}</p>}
        </Section>

        <Section title="Alert rules" description="Which changes are worth a message. Target prices are set per product, from its page.">
          <Row label="Price drops" description="Alert when any price falls by at least this much.">
            <label className="flex h-8 items-center gap-1 rounded-md border border-line bg-bg px-3 focus-within:border-accent">
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={draft.alertMinDropPercent}
                onChange={(e) => set("alertMinDropPercent", Number(e.target.value))}
                className="num w-12 bg-transparent text-right text-[13px] outline-none"
              />
              <span className="text-faint">%</span>
            </label>
          </Row>
          <Row label="Undercuts" description={draft.homeStore ? "Alert when a competitor goes below your price." : "Pick a home store to use this."}>
            <Switch checked={draft.alertUndercut} onChange={(v) => set("alertUndercut", v)} label="Undercut alerts" />
          </Row>
          <Row label="Back in stock" description="Alert when something sold out can be bought again.">
            <Switch checked={draft.alertBackInStock} onChange={(v) => set("alertBackInStock", v)} label="Back-in-stock alerts" />
          </Row>
        </Section>

        <Section title="Notifications" description="Where alerts are delivered.">
          <Row
            label="Telegram"
            description={
              data.telegram ? (
                "Alerts are sent to your chat."
              ) : (
                <>
                  Not set up. Add <code className="num text-fg">TELEGRAM_BOT_TOKEN</code> and <code className="num text-fg">TELEGRAM_CHAT_ID</code> to <code className="num text-fg">.env</code>; until then alerts go to the server log.
                </>
              )
            }
          >
            <div className="flex items-center gap-2">
              {data.telegram ? (
                <Badge tone="down">
                  <IconCheck size={11} /> Connected
                </Badge>
              ) : (
                <Badge>Not set up</Badge>
              )}
              <Button size="sm" icon={<IconSend size={12} />} disabled={test.isPending} onClick={() => test.mutate()}>
                Send test
              </Button>
            </div>
          </Row>
        </Section>

        <Section title="Network" description="Set in the server's environment.">
          <Row label="Proxies" description="Requests rotate through these; a proxy that keeps failing is rested for 10 minutes.">
            <span className="num text-[13px] text-muted">{data.proxies === 0 ? "None (direct)" : `${data.proxies} configured`}</span>
          </Row>
        </Section>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-panel/95 backdrop-blur lg:left-60">
          <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-3 lg:px-8">
            <p className="text-[13px] text-muted">You have unsaved changes.</p>
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" onClick={() => setDraft(data.settings)}>
                Discard
              </Button>
              <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate(draft)}>
                {save.isPending ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Panel title={title} subtitle={description}>
      <div className="space-y-4 p-4">{children}</div>
    </Panel>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium">{label}</p>
      <div className="flex items-center gap-3">
        {children}
        {hint && <span className="num text-2xs text-faint">{hint}</span>}
      </div>
      {error && <p className="mt-1.5 text-xs text-up">{error}</p>}
    </div>
  );
}

function Row({ label, description, children }: { label: ReactNode; description: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-line-soft pb-4 last:border-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">{label}</p>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      {children}
    </div>
  );
}
