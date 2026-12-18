// Minimal RFC 4180 CSV writer. Values with commas, quotes or line breaks are quoted,
// and a byte-order mark is added so Excel opens UTF-8 (₾, £, accents) correctly.

export type Column<T> = { header: string; value: (row: T) => string | number | boolean | Date | null | undefined };

export function toCsv<T>(rows: T[], columns: Column<T>[]): string {
  const lines = [columns.map((c) => escape(c.header)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => escape(c.value(row))).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function escape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
