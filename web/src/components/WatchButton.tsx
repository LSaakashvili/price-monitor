import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ProductSummary } from "../../../src/shared/api";
import { actions } from "../lib/api";
import { money, parseAmount } from "../lib/format";
import { toast } from "../lib/toast";
import { IconStar } from "./icons";
import { Button, cx } from "./ui";

// Watching a product, optionally with a target price ("tell me when anyone sells it for
// ₾2,800 or less"). A star in tables; a button with a small form on the product page.

export function useWatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, watched, targetCents }: { key: string; watched: boolean; targetCents?: number | null }) =>
      watched ? actions.watch(key, targetCents ?? null) : actions.unwatch(key),
    onSuccess: () => queryClient.invalidateQueries({ predicate: (q) => ["products", "product", "overview"].includes(String(q.queryKey[0])) }),
    onError: () => toast("Couldn't update the watchlist", { tone: "error" }),
  });
}

export function WatchStar({ product }: { product: ProductSummary }) {
  const watch = useWatch();
  // Show the new state immediately; the refetch confirms it.
  const watched = watch.isPending ? watch.variables.watched : product.watched;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        watch.mutate({ key: product.key, watched: !watched, targetCents: product.targetCents });
      }}
      className={cx("grid size-7 place-items-center rounded-md transition-colors hover:bg-hover", watched ? "text-accent" : "text-faint hover:text-muted")}
      aria-label={watched ? "Stop watching" : "Watch"}
      title={watched ? "Watching" : "Watch this product"}
    >
      <IconStar filled={watched} size={14} />
    </button>
  );
}

export function WatchControl({ product }: { product: ProductSummary }) {
  const watch = useWatch();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setTarget(product.targetCents ? String(product.targetCents / 100) : "");
  }, [open, product.targetCents]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const save = () => {
    const value = parseAmount(target);
    if (target.trim() && !(value > 0)) {
      toast("That doesn't look like a price", { body: `Try something like ${product.best ? Math.round(product.best.priceCents / 100) : 100}.`, tone: "error" });
      return;
    }
    const targetCents = target.trim() ? Math.round(value * 100) : null;
    watch.mutate(
      { key: product.key, watched: true, targetCents },
      { onSuccess: () => toast(targetCents ? `You'll be alerted at ${money(targetCents, product.currency)} or less` : "Added to your watchlist", { tone: "success" }) },
    );
    setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <Button icon={<IconStar filled={product.watched} size={14} className={product.watched ? "text-accent" : undefined} />} onClick={() => setOpen((o) => !o)}>
        {product.watched ? (product.targetCents ? `Target ${money(product.targetCents, product.currency, { compact: true })}` : "Watching") : "Watch"}
      </Button>
      {open && (
        <div className="absolute top-10 right-0 z-20 w-72 animate-fade-in rounded-xl border border-line bg-raised/95 p-4 shadow-[inset_0_1px_0_#ffffff0f,0_16px_40px_-8px_#000000d9] backdrop-blur-xl">
          <p className="text-[13px] font-medium">Target price</p>
          <p className="mt-1 text-xs text-muted">Get an alert when any store sells it at or below this price. Leave empty to just watch.</p>
          <label className="mt-3 flex h-9 items-center gap-2 rounded-md border border-line bg-bg px-3 focus-within:border-accent">
            <span className="text-faint">₾</span>
            <input
              autoFocus
              inputMode="decimal"
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^\d.,\s]/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder={product.best ? String(Math.round((product.best.priceCents * 0.9) / 100)) : "0"}
              className="num w-full bg-transparent text-[13px] outline-none placeholder:text-faint"
            />
          </label>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" className="flex-1" onClick={save}>
              Save
            </Button>
            {product.watched && (
              <Button
                variant="ghost"
                onClick={() => {
                  watch.mutate({ key: product.key, watched: false });
                  setOpen(false);
                }}
              >
                Stop watching
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
