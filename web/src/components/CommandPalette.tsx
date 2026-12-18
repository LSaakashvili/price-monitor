import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { queries } from "../lib/api";
import { money } from "../lib/format";
import { useHotkey } from "../lib/hooks";
import { IconDownload, IconPlay, IconSearch } from "./icons";
import { navigation } from "./navigation";
import { useStartRun } from "./RunControl";
import { Kbd, cx } from "./ui";

// Ctrl/⌘ K: jump to any product or page, or run an action, without touching the mouse.

type Item = { id: string; group: "Products" | "Pages" | "Actions"; label: string; hint?: ReactNode; icon?: ReactNode; run: () => void };

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const startRun = useStartRun();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const { data: products = [] } = useQuery({ ...queries.products({}), enabled: open });

  const items = useMemo<Item[]>(() => {
    const needle = query.trim().toLowerCase();
    const matches = (...fields: (string | null)[]) => !needle || fields.some((f) => f?.toLowerCase().includes(needle));
    const go = (to: string) => () => navigate(to);

    const pages: Item[] = navigation.filter((n) => matches(n.label)).map((n) => ({ id: n.to, group: "Pages", label: n.label, icon: n.icon, run: go(n.to) }));
    const actionItems: Item[] = [
      { id: "run", group: "Actions" as const, label: "Run a scrape now", icon: <IconPlay size={14} />, run: () => startRun.mutate(undefined) },
      { id: "export", group: "Actions" as const, label: "Export price history (CSV)", icon: <IconDownload size={14} />, run: () => window.location.assign("/api/export.csv") },
    ].filter((a) => matches(a.label));
    const productItems: Item[] = products
      .filter((p) => matches(p.title, p.brand, p.gtin))
      .slice(0, needle ? 8 : 4)
      .map((p) => ({
        id: p.key,
        group: "Products",
        label: p.title,
        hint: <span className="num">{money(p.best?.priceCents, p.currency)}</span>,
        run: go(`/products/${encodeURIComponent(p.key)}`),
      }));
    return [...productItems, ...pages, ...actionItems];
  }, [query, products, navigate, startRun]);

  useEffect(() => {
    setActive(0);
  }, [query]);
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useHotkey(
    (e) => open && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key),
    (e) => {
      e.preventDefault();
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown") setActive((i) => Math.min(items.length - 1, i + 1));
      if (e.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
      if (e.key === "Enter" && items[active]) {
        items[active].run();
        onClose();
      }
    },
    true,
  );

  if (!open) return null;

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/60 px-4 pt-[14vh] backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className="w-full max-w-xl animate-fade-in overflow-hidden rounded-xl border border-line bg-panel shadow-2xl shadow-black/60" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <IconSearch className="text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products, pages and actions…"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.length === 0 && <p className="px-3 py-8 text-center text-xs text-faint">Nothing matches “{query}”</p>}
          {items.map((item, index) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={`${item.group}-${item.id}`}>
                {header && <p className="label px-2.5 pt-2.5 pb-1.5">{header}</p>}
                <button
                  data-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className={cx("flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-[13px]", index === active ? "bg-hover text-fg" : "text-muted")}
                >
                  <span className="text-faint">{item.icon}</span>
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="text-xs text-faint">{item.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
