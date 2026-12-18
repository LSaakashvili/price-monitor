import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { queries } from "../lib/api";
import { useHotkey } from "../lib/hooks";
import { useLive } from "../lib/live";
import { CommandPalette } from "./CommandPalette";
import { IconDownload, IconSearch } from "./icons";
import { navigation } from "./navigation";
import { RunControl } from "./RunControl";
import { Kbd, StoreName, cx } from "./ui";

// The app frame: sidebar navigation (a drawer on small screens), a top bar with search,
// and the page in between.

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden className="shrink-0 drop-shadow-[0_2px_6px_#4b8bff40]">
      <rect width="32" height="32" rx="8" fill="var(--color-accent)" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#ffffff" strokeOpacity="0.25" />
      <path d="M7 21h5v-5h5v-4h4V8h4" fill="none" stroke="#0b0c0e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="25" cy="8" r="2.4" fill="#0b0c0e" />
    </svg>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { data: meta } = useQuery(queries.meta());
  const live = useLive();

  return (
    <div className="flex h-full flex-col gap-6 px-3 py-4">
      <div className="flex items-center gap-3 px-2">
        <Logo />
        <div className="leading-tight">
          <p className="text-[14px] font-semibold tracking-[-0.01em]">Price Monitor</p>
          <p className="text-2xs text-faint">Competitor pricing</p>
        </div>
      </div>

      {meta?.homeStore && (
        <div className="rounded-xl border border-line-soft bg-white/[0.02] px-3 py-2.5">
          <p className="text-2xs text-faint">Tracking prices for</p>
          <StoreName id={meta.homeStore} className="mt-1 text-[13px] font-medium" />
        </div>
      )}

      <nav className="flex flex-col gap-1">
        {navigation.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx(
                "group/nav flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] transition-colors",
                isActive ? "bg-white/[0.06] text-fg shadow-[inset_0_1px_0_#ffffff0d]" : "text-muted hover:bg-white/[0.03] hover:text-fg",
              )
            }
          >
            <span className="opacity-70 transition-opacity group-hover/nav:opacity-100 group-aria-[current=page]/nav:text-accent group-aria-[current=page]/nav:opacity-100">{item.icon}</span>
            <span className="flex-1">{item.label}</span>
            {item.to === "/alerts" && !!meta?.alerts24h && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-2xs font-medium text-white">{meta.alerts24h}</span>}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto space-y-3">
        <RunControl />
        <p className="flex items-center gap-1.5 px-1 text-2xs text-faint">
          <span className={cx("size-1.5 rounded-full", live.connected ? "bg-down" : "bg-faint")} />
          {live.connected ? "Live updates on" : "Reconnecting…"}
        </p>
      </div>
    </div>
  );
}

export function Layout() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const canvas = useRef<HTMLDivElement>(null);

  useHotkey(
    (e) => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k",
    (e) => {
      e.preventDefault();
      setPaletteOpen((open) => !open);
    },
    true,
  );
  useHotkey((e) => e.key === "/", (e) => {
    e.preventDefault();
    setPaletteOpen(true);
  });

  // Each page starts at the top. (Braces matter: newer browsers return a Promise from
  // scrollTo, and an effect must return nothing or a cleanup function.)
  // On wide screens the canvas scrolls on its own; on small ones the window does.
  useEffect(() => {
    window.scrollTo(0, 0);
    canvas.current?.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="min-h-dvh lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-bg lg:block">
        <Sidebar />
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" onClick={() => setDrawerOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <aside className="absolute inset-y-0 left-0 w-72 animate-fade-in border-r border-line bg-bg" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setDrawerOpen(false)} />
          </aside>
        </div>
      )}

      {/* The canvas: pages sit on a raised surface, inset from the frame on wide screens. */}
      <div className="lg:p-2 lg:pl-0">
      <div
        ref={canvas}
        className="relative min-h-dvh bg-canvas lg:h-[calc(100dvh-1rem)] lg:min-h-0 lg:overflow-y-auto lg:rounded-[18px] lg:border lg:border-line-soft lg:shadow-[0_0_0_1px_#00000080,0_8px_40px_-12px_#000000]"
      >
      <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line-soft bg-canvas/80 px-4 backdrop-blur-xl lg:px-10">
        <button className="-ml-1 grid size-8 place-items-center rounded-md text-muted hover:bg-hover lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open menu">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
          </svg>
        </button>
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex h-9 w-full max-w-md items-center gap-2.5 rounded-lg border border-line bg-white/[0.03] px-3 text-[13px] text-faint shadow-[inset_0_1px_0_#ffffff08] transition-colors hover:bg-white/[0.05] hover:text-muted"
        >
          <IconSearch size={14} />
          <span className="flex-1 text-left">Search products…</span>
          <span className="hidden items-center gap-1 sm:flex">
            <Kbd>Ctrl</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
        <div className="ml-auto flex items-center gap-1">
          <a href="/api/export.csv" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] text-muted transition-colors hover:bg-hover hover:text-fg">
            <IconDownload size={14} />
            <span className="hidden sm:inline">Export</span>
          </a>
        </div>
      </header>

      <main key={location.pathname.split("/")[1]} className="mx-auto w-full max-w-[1440px] animate-page-in px-4 py-7 lg:px-10 lg:py-10">
        <Outlet />
      </main>
      </div>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
