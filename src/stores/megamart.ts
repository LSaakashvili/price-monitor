import * as cheerio from "cheerio";
import { z } from "zod";
import type { ScrapedProduct, Store } from "./types.js";

// MegaMart (demo shop): the visible page is in Georgian with European number formatting
// ("1 449,00 ₾"), but like most modern shops it also embeds schema.org product data as
// JSON-LD for search engines. That data is machine-readable, has exact prices and
// barcodes, and survives redesigns far better than CSS selectors, so we read that.

const offerSchema = z.object({
  price: z.coerce.number(),
  priceCurrency: z.string(),
  availability: z.string().optional(),
});

const productSchema = z.object({
  "@type": z.literal("Product"),
  name: z.string(),
  url: z.string(),
  sku: z.string().optional(),
  gtin13: z.string().optional(),
  category: z.string().optional(),
  brand: z.union([z.string(), z.object({ name: z.string() })]).optional(),
  // A product can list one offer or several (e.g. per seller); we take the first.
  offers: z.union([offerSchema, z.array(offerSchema).nonempty()]),
});

/** Pulls every schema.org Product out of a page's JSON-LD blocks. Exported for the tests. */
export function parseJsonLdProducts(html: string, pageUrl: string) {
  const $ = cheerio.load(html);
  const products: ScrapedProduct[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      return; // A broken block on the page shouldn't stop the others from being read.
    }
    for (const node of findProducts(data)) {
      const parsed = productSchema.safeParse(node);
      if (!parsed.success) continue;
      const p = parsed.data;
      const offer = Array.isArray(p.offers) ? p.offers[0] : p.offers;
      if (!offer) continue;
      products.push({
        externalId: p.sku ?? p.gtin13 ?? p.url,
        gtin: p.gtin13,
        title: p.name.trim(),
        brand: typeof p.brand === "string" ? p.brand : p.brand?.name,
        category: p.category,
        url: new URL(p.url, pageUrl).toString(),
        priceCents: Math.round(offer.price * 100),
        currency: offer.priceCurrency,
        inStock: !offer.availability || /InStock|LimitedAvailability/i.test(offer.availability),
      });
    }
  });

  const next = $('link[rel="next"]').attr("href");
  return { products, nextUrl: next ? new URL(next, pageUrl).toString() : undefined };
}

/** Products can sit at the top level, in an @graph, or inside an ItemList. Walk them all. */
function findProducts(data: unknown): unknown[] {
  if (Array.isArray(data)) return data.flatMap(findProducts);
  if (!data || typeof data !== "object") return [];
  const node = data as Record<string, unknown>;
  if (node["@type"] === "Product") return [node];
  return [node["@graph"], node.itemListElement, node.item].flatMap((child) => (child ? findProducts(child) : []));
}

export const megaMart: Store = {
  id: "megamart",
  name: "MegaMart",
  engine: "http",
  method: "JSON-LD structured data",
  homepage: (config) => `${config.demoUrl}/megamart/products`,

  async scrape({ http, config, log, maxPages, progress }) {
    const all: ScrapedProduct[] = [];
    let url: string | undefined = `${config.demoUrl}/megamart/products`;

    for (let page = 1; url && page <= maxPages; page++) {
      const { products, nextUrl } = parseJsonLdProducts(await http.getHtml(url), url);
      all.push(...products);
      log.info(`Page ${page}: ${products.length} products from JSON-LD`);
      progress({ pages: page, products: all.length });
      url = nextUrl;
    }
    return all;
  },
};
