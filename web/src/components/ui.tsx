import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import type { Position } from "../../../src/shared/api";
import { percent } from "../lib/format";
import { storeColor, useStores } from "../lib/stores";

// The building blocks every screen is made of. Kept deliberately few: panels, buttons,
// badges and a handful of data-specific pieces (store dots, price deltas, positions).

export const cx = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("card flex min-w-0 flex-col overflow-hidden", className)}>
      {(title || actions) && (
        <header className="flex min-h-14 items-center gap-3 border-b border-line-soft px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em]">{title}</h2>
            {subtitle && <p className="mt-0.5 truncate text-xs text-faint">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={cx("min-h-0 flex-1", bodyClassName)}>{children}</div>
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  icon?: ReactNode;
};

export function Button({ variant = "secondary", size = "md", icon, className, children, ...props }: ButtonProps) {
  return (
    <button
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] active:translate-y-px disabled:pointer-events-none disabled:opacity-50",
        size === "md" ? "h-9 px-3.5 text-[13px]" : "h-7 px-2.5 text-xs",
        variant === "primary" &&
          "bg-accent text-white shadow-[inset_0_1px_0_0_#ffffff38,0_1px_2px_0_#00000066,0_0_0_1px_#2f6fe0] hover:bg-accent-strong",
        variant === "secondary" && "border border-line bg-raised text-fg shadow-[inset_0_1px_0_0_#ffffff0a] hover:bg-hover",
        variant === "ghost" && "text-muted hover:bg-hover hover:text-fg",
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

const badgeTones = {
  neutral: "bg-white/[0.04] text-muted border-line",
  accent: "bg-accent-soft text-accent border-transparent",
  down: "bg-down-soft text-down border-transparent",
  up: "bg-up-soft text-up border-transparent",
  warn: "bg-warn-soft text-warn border-transparent",
};

export function Badge({ tone = "neutral", children, className }: { tone?: keyof typeof badgeTones; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-2xs font-medium whitespace-nowrap", badgeTones[tone], className)}>
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="num inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-line bg-white/[0.03] px-1 text-[10px] text-faint">{children}</kbd>;
}

export function StoreDot({ store, size = 8 }: { store: string; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: storeColor(store) }} />;
}

export function StoreName({ id, className }: { id: string; className?: string }) {
  const stores = useStores();
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-1.5", className)}>
      <StoreDot store={id} />
      <span className="truncate">{stores.name(id)}</span>
      {stores.home === id && <span className="text-2xs text-faint">(you)</span>}
    </span>
  );
}

/** A price change. Down is green, up is red, as on any price tracker. */
export function Delta({ value, className, muted }: { value: number | null | undefined; className?: string; muted?: boolean }) {
  if (value == null) return <span className={cx("num text-faint", className)}>–</span>;
  const tone = value < 0 ? "text-down" : value > 0 ? "text-up" : "text-faint";
  return <span className={cx("num", muted ? "text-muted" : tone, className)}>{percent(value)}</span>;
}

/** The home store's price against the cheapest competitor. Above zero means "you're dearer". */
export function Gap({ value }: { value: number | null }) {
  if (value == null) return <span className="num text-faint">–</span>;
  if (value <= 0) return <span className="num text-down">{value === 0 ? "matched" : percent(value)}</span>;
  return <span className={cx("num", value >= 5 ? "text-up" : "text-warn")}>{percent(value)}</span>;
}

const positionLabel: Record<Position, { text: string; tone: keyof typeof badgeTones }> = {
  cheapest: { text: "Cheapest", tone: "down" },
  middle: { text: "Middle", tone: "warn" },
  priciest: { text: "Priciest", tone: "up" },
  only: { text: "Only seller", tone: "neutral" },
};

export function PositionBadge({ position }: { position: Position | null }) {
  if (!position) return <span className="text-faint">–</span>;
  const { text, tone } = positionLabel[position];
  return <Badge tone={tone}>{text}</Badge>;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
}: {
  options: { value: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex shrink-0 rounded-[10px] border border-line-soft bg-white/[0.03] p-[3px]" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-[7px] font-medium whitespace-nowrap transition-colors",
            size === "md" ? "h-7 px-3 text-xs" : "h-6 px-2.5 text-2xs",
            o.value === value ? "bg-hover text-fg shadow-[inset_0_1px_0_0_#ffffff0f,0_0_0_1px_var(--color-line),0_1px_2px_#00000080]" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
          {o.count !== undefined && <span className={cx("num text-2xs", o.value === value ? "text-muted" : "text-faint")}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={cx(
          "h-9 appearance-none rounded-lg border border-line bg-raised pr-8 pl-3 text-[13px] text-fg shadow-[inset_0_1px_0_0_#ffffff0a] outline-none hover:bg-hover focus:border-accent",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <svg className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-faint" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M3.5 6 8 10.5 12.5 6" />
      </svg>
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative h-[22px] w-10 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        checked ? "bg-accent shadow-[inset_0_1px_0_#ffffff30]" : "bg-white/10 shadow-[inset_0_1px_2px_#00000080]",
      )}
    >
      <span className={cx("absolute top-[3px] left-[3px] size-4 rounded-full bg-white shadow-[0_1px_3px_#00000080] transition-transform duration-200", checked && "translate-x-[18px]")} />
    </button>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-shimmer rounded-[var(--radius-card)] bg-[linear-gradient(90deg,var(--color-panel)_0%,var(--color-raised)_50%,var(--color-panel)_100%)] bg-[length:200%_100%]", className)} />;
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon && <div className="mb-2 grid size-11 place-items-center rounded-xl border border-line bg-raised text-muted shadow-[inset_0_1px_0_#ffffff0f]">{icon}</div>}
      <p className="text-[14px] font-semibold">{title}</p>
      {body && <p className="max-w-sm text-xs text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ error }: { error: unknown }) {
  return <Empty title="Couldn't load this" body={error instanceof Error ? error.message : "Please try again in a moment."} />;
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em]">{title}</h1>
        {description && <p className="mt-1.5 text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
