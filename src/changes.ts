// Comparing a product's new snapshot with its previous one.

export type Snapshot = { priceCents: number; inStock: boolean };

export type ChangeKind = "price_drop" | "price_rise" | "back_in_stock" | "out_of_stock";

export type Change = {
  kind: ChangeKind;
  before: Snapshot;
  after: Snapshot;
  /** Relative price change in percent, negative for drops. 0 for pure stock changes. */
  percent: number;
};

/**
 * What changed between two snapshots, or undefined if nothing did (or the product is new).
 * Stock changes win over price changes: "back in stock" is the more useful message.
 */
export function compare(before: Snapshot | undefined, after: Snapshot): Change | undefined {
  if (!before) return undefined;

  const percent = before.priceCents === 0 ? 0 : ((after.priceCents - before.priceCents) / before.priceCents) * 100;
  const rounded = Math.round(percent * 10) / 10;

  if (!before.inStock && after.inStock) return { kind: "back_in_stock", before, after, percent: rounded };
  if (before.inStock && !after.inStock) return { kind: "out_of_stock", before, after, percent: rounded };
  if (after.priceCents < before.priceCents) return { kind: "price_drop", before, after, percent: rounded };
  if (after.priceCents > before.priceCents) return { kind: "price_rise", before, after, percent: rounded };
  return undefined;
}

