import type { Response } from "playwright";
import { z } from "zod";
import type { ScrapedProduct, Store } from "./types.js";

// Gadgetly (demo shop): a JavaScript app. The HTML is an empty shell; products arrive
// from a private JSON API that only answers requests carrying a session token the page
// script receives. Fetching the API directly gets a 401.
//
// So we let a real browser run the page and listen to the API responses it receives,
// instead of reading the rendered cards. The JSON has exact prices in minor units and
// the barcode, and it doesn't break when the shop restyles its cards.

const itemSchema = z.object({
  id: z.string(),
  title: z.string(),
  brand: z.string().optional(),
  ean: z.string().optional(),
  category: z.string().optional(),
  price: z.object({ amount: z.number().int(), currency: z.string() }),
  stock: z.string(),
  href: z.string(),
});

const pageSchema = z.object({ page: z.number(), pages: z.number(), items: z.array(z.unknown()) });

/** Turns one API page into products, skipping items that don't match the expected shape. */
export function parseGadgetlyPage(json: unknown, baseUrl: string) {
  const page = pageSchema.parse(json);
  const products: ScrapedProduct[] = [];
  for (const raw of page.items) {
    const item = itemSchema.safeParse(raw);
    if (!item.success) continue;
    const p = item.data;
    products.push({
      externalId: p.id,
      gtin: p.ean,
      title: p.title.trim(),
      brand: p.brand,
      category: p.category,
      url: new URL(p.href, baseUrl).toString(),
      priceCents: p.price.amount,
      currency: p.price.currency,
      inStock: p.stock === "in_stock",
    });
  }
  return { products, page: page.page, pages: page.pages };
}

export const gadgetly: Store = {
  id: "gadgetly",
  name: "Gadgetly",
  engine: "browser",
  method: "Headless browser · API capture",
  homepage: (config) => `${config.demoUrl}/gadgetly/`,

  async scrape({ browser, config, log, maxPages, progress }) {
    const start = `${config.demoUrl}/gadgetly/`;

    return browser.withPage(async (page) => {
      const found = new Map<string, ScrapedProduct>();
      let loaded = 0;
      let total = 1;

      const isCatalog = (res: Response) => res.url().includes("/gadgetly/api/catalog") && res.ok();
      const capture = async (res: Response) => {
        const { products, pages } = parseGadgetlyPage(await res.json(), start);
        for (const p of products) found.set(p.externalId, p);
        loaded += 1;
        total = pages;
        log.info(`Page ${loaded}/${pages}: ${products.length} products from the API`);
        progress({ pages: loaded, products: found.size });
      };

      // The first page loads by itself shortly after the shell renders.
      const [first] = await Promise.all([page.waitForResponse(isCatalog, { timeout: 20_000 }), page.goto(start, { waitUntil: "domcontentloaded" })]);
      await capture(first);

      // Then "Show more" fetches one page at a time, like infinite scroll.
      while (loaded < Math.min(total, maxPages)) {
        const [next] = await Promise.all([page.waitForResponse(isCatalog, { timeout: 15_000 }), page.locator("#more").click()]);
        await capture(next);
      }
      return [...found.values()];
    });
  },
};
