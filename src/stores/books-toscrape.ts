import * as cheerio from "cheerio";
import { parsePrice } from "../scraping/price.js";
import type { ScrapedProduct, Store } from "./types.js";

// books.toscrape.com: a public sandbox bookshop made for scraping practice.
// Plain server-rendered HTML with "next" pagination, so cheerio is all we need.

const BASE = "https://books.toscrape.com/catalogue/";

/** Reads every book card on one catalogue page. Exported for the tests. */
export function parseBookListing(html: string, pageUrl: string) {
  const $ = cheerio.load(html);
  const products: ScrapedProduct[] = [];

  $("article.product_pod").each((_, el) => {
    const card = $(el);
    const link = card.find("h3 a");
    const href = link.attr("href");
    const price = parsePrice(card.find(".price_color").text());
    if (!href || !price) return;

    const url = new URL(href, pageUrl).toString();
    products.push({
      // URLs look like /catalogue/a-light-in-the-attic_1000/index.html; the slug is stable.
      externalId: url.split("/").at(-2) ?? url,
      // The visible title is truncated ("A Light in the ..."); the full one is in the title attribute.
      title: link.attr("title")?.trim() || link.text().trim(),
      url,
      priceCents: price.cents,
      currency: price.currency ?? "GBP",
      inStock: /in stock/i.test(card.find(".availability").text()),
    });
  });

  const next = $("li.next a").attr("href");
  return { products, nextUrl: next ? new URL(next, pageUrl).toString() : undefined };
}

export const booksToScrape: Store = {
  id: "books-toscrape",
  name: "Books to Scrape",
  engine: "http",
  method: "HTML · CSS selectors",
  homepage: () => "https://books.toscrape.com/",

  async scrape({ http, log, maxPages, progress }) {
    const all: ScrapedProduct[] = [];
    let url: string | undefined = `${BASE}page-1.html`;

    for (let page = 1; url && page <= maxPages; page++) {
      const { products, nextUrl } = parseBookListing(await http.getHtml(url), url);
      all.push(...products);
      log.info(`Page ${page}: ${products.length} books`);
      progress({ pages: page, products: all.length });
      url = nextUrl;
    }
    return all;
  },
};
