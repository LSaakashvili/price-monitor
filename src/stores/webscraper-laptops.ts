import { parsePrice } from "../scraping/price.js";
import type { ScrapedProduct, Store } from "./types.js";

// webscraper.io's test shop, "AJAX" edition: products are loaded with JavaScript and the
// pagination buttons swap the list in place without changing the URL. A plain HTTP
// request returns an empty shell, so this store is read with a real browser.

const START_URL = "https://webscraper.io/test-sites/e-commerce/ajax/computers/laptops";
const CARD = ".thumbnail";

type RawCard = { href: string; title: string; price: string };

export const webscraperLaptops: Store = {
  id: "webscraper-laptops",
  name: "Web Scraper test shop · Laptops",
  engine: "browser",
  method: "Headless browser · DOM",
  homepage: () => START_URL,

  async scrape({ browser, log, maxPages, progress }) {
    return browser.withPage(async (page) => {
      await page.goto(START_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForSelector(CARD, { timeout: 20_000 });

      const products = new Map<string, ScrapedProduct>();
      const lastPage = Number(await page.locator(".pagination .page").last().getAttribute("data-id")) || 1;

      for (let n = 1; n <= Math.min(lastPage, maxPages); n++) {
        if (n > 1) {
          // Clicking a page button replaces the cards; wait until the first card is a different product.
          const before = await page.locator(`${CARD} a.title`).first().getAttribute("href");
          await page.locator(`.pagination .page[data-id="${n}"]`).click();
          await page.waitForFunction(
            ([selector, previous]) => document.querySelector(selector!)?.getAttribute("href") !== previous,
            [`${CARD} a.title`, before] as const,
            { timeout: 15_000 },
          );
        }

        const cards: RawCard[] = await page.$$eval(CARD, (nodes) =>
          nodes.map((node) => {
            const link = node.querySelector<HTMLAnchorElement>("a.title");
            return {
              href: link?.getAttribute("href") ?? "",
              title: link?.getAttribute("title") ?? link?.textContent ?? "",
              price: node.querySelector(".price")?.textContent ?? "",
            };
          }),
        );

        for (const card of cards) {
          const price = parsePrice(card.price);
          if (!card.href || !price) continue;
          const url = new URL(card.href, START_URL).toString();
          products.set(url, {
            externalId: url.split("/").at(-1) ?? url, // /product/60 → "60"
            title: card.title.trim(),
            url,
            priceCents: price.cents,
            currency: price.currency ?? "USD",
            inStock: true, // the test shop has no stock information
          });
        }
        log.info(`Page ${n}: ${cards.length} laptops`);
        progress({ pages: n, products: products.size });
      }
      return [...products.values()];
    });
  },
};
