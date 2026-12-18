import * as cheerio from "cheerio";
import { parsePrice } from "../scraping/price.js";
import type { ScrapedProduct, Store } from "./types.js";

// TechZone (demo shop): classic server-rendered HTML. Everything needed is in the markup,
// so a plain HTTP request plus CSS selectors does the job, which is the fastest and
// cheapest way to scrape and the first thing to try on any site.

/** Reads every product tile on one catalogue page. Exported for the tests. */
export function parseTechZoneListing(html: string, pageUrl: string) {
  const $ = cheerio.load(html);
  const products: ScrapedProduct[] = [];

  $("article.tile").each((_, el) => {
    const tile = $(el);
    const link = tile.find("a.tile__name");
    const href = link.attr("href");
    const gtin = tile.attr("data-ean");
    // <ins> is the price you pay; <del> is the old price shown during a sale.
    const price = parsePrice(tile.find(".tile__price ins").text());
    if (!href || !gtin || !price) return;

    products.push({
      externalId: gtin,
      gtin,
      title: link.text().trim(),
      brand: tile.find(".tile__brand").text().trim() || undefined,
      category: tile.find(".tile__cat").text().trim() || undefined,
      url: new URL(href, pageUrl).toString(),
      priceCents: price.cents,
      currency: price.currency ?? "GEL",
      inStock: tile.find(".badge--stock").length > 0,
    });
  });

  const next = $("a.pager__next").attr("href");
  return { products, nextUrl: next ? new URL(next, pageUrl).toString() : undefined };
}

export const techZone: Store = {
  id: "techzone",
  name: "TechZone",
  engine: "http",
  method: "HTML · CSS selectors",
  homepage: (config) => `${config.demoUrl}/techzone/catalog`,

  async scrape({ http, config, log, maxPages, progress }) {
    const all: ScrapedProduct[] = [];
    let url: string | undefined = `${config.demoUrl}/techzone/catalog`;

    for (let page = 1; url && page <= maxPages; page++) {
      const { products, nextUrl } = parseTechZoneListing(await http.getHtml(url), url);
      all.push(...products);
      log.info(`Page ${page}: ${products.length} products`);
      progress({ pages: page, products: all.length });
      url = nextUrl;
    }
    return all;
  },
};
