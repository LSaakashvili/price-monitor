import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatCents, parsePrice } from "../src/scraping/price.js";
import { parseBookListing } from "../src/stores/books-toscrape.js";
import { parseGadgetlyPage } from "../src/stores/gadgetly.js";
import { parseJsonLdProducts } from "../src/stores/megamart.js";
import { parseTechZoneListing } from "../src/stores/techzone.js";

// Parsers are tested against pages saved from the real sites (tests/fixtures), so a
// change in a site's markup shows up here as a failing test, not as wrong prices.

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("parsePrice", () => {
  it.each([
    ["£51.77", 5177, "GBP"],
    ["$1,139.54", 113954, "USD"],
    ["1.139,54 €", 113954, "EUR"],
    ["₾3,828.99", 382899, "GEL"],
    ["1 449,00 ₾", 144900, "GEL"],
    ["1 299 CZK", 129900, "CZK"],
    ["1,299", 129900, undefined],
    ["Price: 12", 1200, undefined],
    ["€ 0,5", 50, "EUR"],
  ])("reads %s", (text, cents, currency) => {
    expect(parsePrice(text)).toEqual({ cents, currency });
  });

  it("returns undefined when there is no number", () => {
    expect(parsePrice("Call for price")).toBeUndefined();
  });
});

describe("formatCents", () => {
  it("uses the currency symbol when it knows one", () => {
    expect(formatCents(113954, "USD")).toBe("$1,139.54");
    expect(formatCents(5000, "GEL")).toBe("₾50.00");
    expect(formatCents(129900, "CZK")).toBe("1,299.00 CZK");
  });
});

describe("TechZone (HTML)", () => {
  const url = "http://localhost:4200/techzone/catalog";
  const { products, nextUrl } = parseTechZoneListing(fixture("techzone-page-1.html"), url);

  it("reads every tile with its barcode, brand and category", () => {
    expect(products).toHaveLength(12);
    expect(products[0]).toEqual({
      externalId: "2000000000015",
      gtin: "2000000000015",
      title: 'LG 55" OLED evo C4 4K Smart TV',
      brand: "LG",
      category: "TV & Audio",
      url: "http://localhost:4200/techzone/item/2000000000015",
      priceCents: 379900,
      currency: "GEL",
      inStock: true,
    });
  });

  it("reads stock", () => {
    expect(products.filter((p) => !p.inStock).map((p) => p.title)).toEqual(["Sony WH-1000XM5 Wireless Headphones"]);
  });

  it("takes the sale price, not the crossed-out one", () => {
    const html = `<article class="tile" data-ean="1"><a class="tile__name" href="/x">X</a>
      <div class="tile__price"><ins>₾1,449.00</ins><del>₾1,549.00</del></div><span class="badge badge--stock">In stock</span></article>`;
    expect(parseTechZoneListing(html, url).products[0]?.priceCents).toBe(144900);
  });

  it("follows the next-page link", () => {
    expect(nextUrl).toBe("http://localhost:4200/techzone/catalog?page=2");
  });
});

describe("MegaMart (JSON-LD)", () => {
  const url = "http://localhost:4200/megamart/products";
  const { products, nextUrl } = parseJsonLdProducts(fixture("megamart-page-1.html"), url);

  it("reads products from the structured data, ignoring the Georgian page text", () => {
    expect(products).toHaveLength(15);
    expect(products[0]).toMatchObject({
      externalId: "MM-000015",
      gtin: "2000000000015",
      title: 'LG 55" OLED evo C4 4K Smart TV',
      brand: "LG",
      priceCents: 378900,
      currency: "GEL",
      inStock: true,
    });
  });

  it("finds products at the top level, in @graph and in ItemLists, and skips broken blocks", () => {
    const product = (name: string, availability: string) => ({
      "@type": "Product",
      name,
      url: `/p/${name}`,
      offers: [{ price: "10.50", priceCurrency: "EUR", availability }],
    });
    const html = `
      <script type="application/ld+json">${JSON.stringify(product("a", "https://schema.org/InStock"))}</script>
      <script type="application/ld+json">{ not json </script>
      <script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "WebPage" }, product("b", "https://schema.org/OutOfStock")] })}</script>`;
    const found = parseJsonLdProducts(html, "https://shop.test/").products;
    expect(found.map((p) => [p.title, p.priceCents, p.inStock, p.url])).toEqual([
      ["a", 1050, true, "https://shop.test/p/a"],
      ["b", 1050, false, "https://shop.test/p/b"],
    ]);
  });

  it("follows rel=next", () => {
    expect(nextUrl).toBe("http://localhost:4200/megamart/products?offset=15");
  });
});

describe("Gadgetly (API capture)", () => {
  const page = {
    page: 1,
    pages: 3,
    items: [
      {
        id: "GDG-00015",
        title: 'LG 55" OLED evo C4 4K Smart TV',
        brand: "LG",
        ean: "2000000000015",
        category: "TV & Audio",
        price: { amount: 347900, currency: "GEL", formatted: "3,479 ₾" },
        compareAt: null,
        stock: "in_stock",
        href: "/gadgetly/p/lg-55-oled-evo-c4-4k-smart-tv",
      },
      { id: "broken", title: "Missing price" },
      { id: "GDG-00053", title: "Sony WH-1000XM5", price: { amount: 99900, currency: "GEL" }, stock: "sold_out", href: "/gadgetly/p/sony" },
    ],
  };

  it("maps API items to products and skips malformed ones", () => {
    const { products, pages } = parseGadgetlyPage(page, "http://localhost:4200/gadgetly/");
    expect(pages).toBe(3);
    expect(products.map((p) => [p.externalId, p.priceCents, p.inStock, p.gtin])).toEqual([
      ["GDG-00015", 347900, true, "2000000000015"],
      ["GDG-00053", 99900, false, undefined],
    ]);
    expect(products[0]?.url).toBe("http://localhost:4200/gadgetly/p/lg-55-oled-evo-c4-4k-smart-tv");
  });

  it("rejects a response that isn't a catalogue page", () => {
    expect(() => parseGadgetlyPage({ error: "Session expired" }, "http://x/")).toThrow();
  });
});

describe("books.toscrape.com (practice site)", () => {
  const url = "https://books.toscrape.com/catalogue/page-2.html";
  const { products, nextUrl } = parseBookListing(fixture("books-page-2.html"), url);

  it("reads the full title, absolute URL, price and stock", () => {
    expect(products).toHaveLength(20);
    expect(products[0]).toEqual({
      externalId: "in-her-wake_980",
      title: "In Her Wake",
      url: "https://books.toscrape.com/catalogue/in-her-wake_980/index.html",
      priceCents: 1284,
      currency: "GBP",
      inStock: true,
    });
    expect(nextUrl).toBe("https://books.toscrape.com/catalogue/page-3.html");
  });
});
