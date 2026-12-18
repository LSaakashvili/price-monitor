import { useSyncExternalStore } from "react";

// Minimal toast notifications: a module-level list that any code (including non-React
// code like the live-run listener) can push to, rendered by <Toaster /> once.

export type Toast = { id: number; title: string; body?: string; tone: "neutral" | "success" | "error" };

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(title: string, options: { body?: string; tone?: Toast["tone"]; ms?: number } = {}) {
  const item: Toast = { id: nextId++, title, body: options.body, tone: options.tone ?? "neutral" };
  toasts = [...toasts.slice(-3), item];
  emit();
  setTimeout(() => dismiss(item.id), options.ms ?? 4500);
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const toneClass: Record<Toast["tone"], string> = {
  neutral: "bg-fg",
  success: "bg-down",
  error: "bg-up",
};

export function Toaster() {
  const items = useSyncExternalStore(subscribe, () => toasts);
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-80 flex-col gap-2" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className="pointer-events-auto flex animate-fade-in gap-3 rounded-xl border border-line bg-raised/90 p-3.5 shadow-[inset_0_1px_0_#ffffff0f,0_16px_40px_-8px_#000000d9] backdrop-blur-xl">
          <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${toneClass[t.tone]}`} />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium">{t.title}</p>
            {t.body && <p className="mt-0.5 text-xs text-muted">{t.body}</p>}
          </div>
          <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg" aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
