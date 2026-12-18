// Turning the price text a store shows ("£51.77", "$1,139.54", "1.139,54 €", "1 299 Kč")
// into integer cents plus a currency code.

const SYMBOLS: Record<string, string> = {
  $: "USD",
  "£": "GBP",
  "€": "EUR",
  "₾": "GEL",
  "¥": "JPY",
  "₽": "RUB",
  "₺": "TRY",
};

export type ParsedPrice = { cents: number; currency: string | undefined };

export function parsePrice(text: string): ParsedPrice | undefined {
  const currency = detectCurrency(text);
  // Keep digits and the two characters stores use as separators.
  const raw = text.replace(/[^\d.,]/g, "");
  if (!/\d/.test(raw)) return undefined;

  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  const lastSep = Math.max(lastDot, lastComma);

  let whole = raw;
  let fraction = "";
  // The last separator is a decimal point only if 1–2 digits follow it.
  // "1,139.54" → decimal ".", "1.139,54" → decimal ",", "1,299" → thousands separator.
  if (lastSep !== -1 && raw.length - lastSep - 1 <= 2) {
    whole = raw.slice(0, lastSep);
    fraction = raw.slice(lastSep + 1);
  }
  whole = whole.replace(/[.,]/g, "");

  const cents = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0") || "0");
  return Number.isFinite(cents) ? { cents, currency } : undefined;
}

function detectCurrency(text: string) {
  const code = text.match(/\b([A-Z]{3})\b/)?.[1];
  if (code) return code;
  for (const [symbol, iso] of Object.entries(SYMBOLS)) if (text.includes(symbol)) return iso;
  return undefined;
}

/** 12345 → "123.45" (optionally with a currency symbol in front). */
export function formatCents(cents: number, currency?: string) {
  const amount = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const symbol = Object.entries(SYMBOLS).find(([, iso]) => iso === currency)?.[0];
  if (symbol) return `${symbol}${amount}`;
  return currency ? `${amount} ${currency}` : amount;
}
