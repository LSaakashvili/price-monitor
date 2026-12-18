import { booksToScrape } from "./books-toscrape.js";
import { gadgetly } from "./gadgetly.js";
import { megaMart } from "./megamart.js";
import { techZone } from "./techzone.js";
import type { Store } from "./types.js";
import { webscraperLaptops } from "./webscraper-laptops.js";

// Every store the monitor knows how to scrape. To add one, create a file next to this
// one that exports a `Store` and list it here. Which ones actually run is set with the
// STORES environment variable.
//
// techzone, megamart, gadgetly   the bundled demo shops (npm run demo)
// books-toscrape, webscraper-*   public practice sites, handy for trying real requests
export const stores: Store[] = [techZone, megaMart, gadgetly, booksToScrape, webscraperLaptops];

export const storeById = (id: string) => stores.find((s) => s.id === id);

/** The stores with the given ids, in that order. Throws on an unknown id. */
export function findStores(ids: string[]): Store[] {
  const unknown = ids.filter((id) => !storeById(id));
  if (unknown.length) {
    throw new Error(`Unknown store: ${unknown.join(", ")}. Available: ${stores.map((s) => s.id).join(", ")}`);
  }
  return ids.map((id) => storeById(id)!);
}
