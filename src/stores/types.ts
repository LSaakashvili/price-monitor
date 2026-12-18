import type { Config } from "../config.js";
import type { Logger } from "../log.js";
import type { BrowserPool } from "../scraping/browser.js";
import type { HttpClient } from "../scraping/http.js";

/** One product as read from a store page, before it touches the database. */
export type ScrapedProduct = {
  /** The store's own id for the product (SKU, URL slug…). Must stay the same between runs. */
  externalId: string;
  title: string;
  url: string;
  priceCents: number;
  currency: string;
  inStock: boolean;
  /** Barcode (EAN/UPC), when the store publishes one. Used to match listings across stores. */
  gtin?: string;
  brand?: string;
  category?: string;
};

export type ScrapeContext = {
  http: HttpClient;
  browser: Pick<BrowserPool, "withPage">;
  log: Logger;
  config: Config;
  /** Upper limit on listing pages to visit; keeps test runs short. */
  maxPages: number;
  /** Call after each page so progress shows up live. */
  progress: (update: { pages: number; products: number }) => void;
};

/**
 * A store the monitor knows how to read. Adding a new store means writing one of these
 * and listing it in stores/index.ts; nothing else in the pipeline changes.
 */
export type Store = {
  id: string;
  name: string;
  /** "http" stores are parsed from raw HTML; "browser" stores need JavaScript to render. */
  engine: "http" | "browser";
  /** How the data is read, in a few words, for the dashboard. */
  method: string;
  homepage: (config: Config) => string;
  scrape: (ctx: ScrapeContext) => Promise<ScrapedProduct[]>;
};
