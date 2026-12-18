// Formatting for numbers, money and time. One place, so every screen says "₾1,299.00",
// "−4.2%" and "3h ago" the same way.

const symbols: Record<string, string> = { GEL: "₾", USD: "$", EUR: "€", GBP: "£" };

/** 129900 → "₾1,299.00". `compact` drops the decimals for whole amounts: "₾1,299". */
export function money(cents: number | null | undefined, currency = "GEL", options: { compact?: boolean } = {}) {
  if (cents == null) return "–";
  const value = cents / 100;
  const whole = options.compact && Number.isInteger(value);
  const text = value.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
  const symbol = symbols[currency];
  return symbol ? `${symbol}${text}` : `${text} ${currency}`;
}

/** 4.2 → "+4.2%", −4.2 → "−4.2%" (a real minus sign, so columns align). */
export function percent(value: number | null | undefined, options: { signed?: boolean; digits?: number } = {}) {
  if (value == null || Number.isNaN(value)) return "–";
  const { signed = true, digits = 1 } = options;
  const abs = Math.abs(value).toFixed(digits);
  if (!signed || Number(abs) === 0) return `${abs}%`;
  return `${value < 0 ? "−" : "+"}${abs}%`;
}

export const share = (value: number | null | undefined) => (value == null ? "–" : `${Math.round(value * 100)}%`);

export function count(n: number) {
  return n.toLocaleString("en-US");
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" });

/** "just now", "5 min ago", "in 3 hr", "yesterday"… */
export function relative(iso: string | Date | null | undefined, now = Date.now()) {
  if (!iso) return "–";
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  if (abs < 45_000) return diff < 0 ? "just now" : "in a moment";
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), "day");
  return date(iso);
}

/** "18 Dec" or "18 Dec 2025" when not this year. */
export function date(iso: string | Date) {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "18 Dec, 08:00". */
export function dateTime(iso: string | Date) {
  return `${date(iso)}, ${time(iso)}`;
}

export function time(iso: string | Date, seconds = false) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });
}

/** 1350 → "1.4s", 95_000 → "1m 35s". */
export function duration(ms: number | null | undefined) {
  if (ms == null) return "–";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${count(n)} ${n === 1 ? one : many}`;
}

/**
 * Reads a typed amount the way people write it: "3500", "3 500", "3,500", "3,500.50",
 * "3500,5". A comma followed by exactly three digits is a thousands separator; any other
 * comma is a decimal point. Returns NaN for anything else.
 */
export function parseAmount(text: string) {
  const compact = text.replace(/\s/g, "");
  const normalised = /,\d{3}(?!\d)/.test(compact) ? compact.replace(/,/g, "") : compact.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(normalised) ? Number(normalised) : Number.NaN;
}
