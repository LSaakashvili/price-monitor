import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Logo } from "../components/Layout";
import { useStartRun } from "../components/RunControl";
import { IconPlay } from "../components/icons";
import { Button } from "../components/ui";
import { actions } from "../lib/api";
import { useLive } from "../lib/live";
import { toast } from "../lib/toast";

// Shown while the database is empty: how to get the first prices in. Everything after
// starting the demo shops happens from here, since the CLI can't open the embedded
// database while the server has it.

export function Onboarding() {
  const start = useStartRun();
  const { running } = useLive();
  const queryClient = useQueryClient();

  const history = useMutation({
    mutationFn: actions.importDemoHistory,
    onSuccess: () => {
      toast("Imported 90 days of demo prices", { tone: "success" });
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast("Import failed", { body: error.message, tone: "error" }),
  });
  const busy = running || start.isPending || history.isPending;

  return (
    <div className="mx-auto max-w-xl py-10">
      <Logo />
      <h1 className="mt-5 text-2xl font-semibold tracking-tight">No prices yet</h1>
      <p className="mt-2 text-[13px] text-muted">The monitor fills up as stores are scraped. To try it with the bundled demo shops:</p>
      <ol className="mt-6 space-y-3">
        <Step n={1} title="Start the demo shops" body="Three local competitor shops with realistic, changing prices. Already running if you started with npm run dev.">
          <code className="num inline-block rounded border border-line bg-bg px-2 py-1 text-xs text-fg">npm run demo</code>
        </Step>
        <Step n={2} title="Import their history" body="90 days of prices, so charts and trends work from the first minute. Takes about 15 seconds.">
          <Button size="sm" disabled={busy} onClick={() => history.mutate()}>
            {history.isPending ? "Importing…" : "Import demo history"}
          </Button>
        </Step>
        <Step n={3} title="Scrape them live" body="Reads all three shops right now. Works with or without step 2; later runs follow the schedule.">
          <Button size="sm" variant="primary" icon={<IconPlay size={11} />} disabled={busy} onClick={() => start.mutate(undefined)}>
            {running ? "Scraping…" : "Scrape now"}
          </Button>
        </Step>
      </ol>
    </div>
  );
}

function Step({ n, title, body, children }: { n: number; title: string; body: string; children: ReactNode }) {
  return (
    <li className="card flex gap-4 p-5">
      <span className="num grid size-6 shrink-0 place-items-center rounded-full border border-line text-xs text-muted">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">{title}</p>
        <p className="mt-0.5 text-xs text-muted">{body}</p>
        <div className="mt-2.5">{children}</div>
      </div>
    </li>
  );
}
