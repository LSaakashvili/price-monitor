import { describe, expect, it } from "vitest";
import { catalog, ean13 } from "../demo/catalog.js";
import { offerFor, profiles, shopOffers } from "../demo/pricing.js";

// The demo shops have to be believable: stable prices, realistic sales, valid barcodes.

describe("demo catalogue", () => {
  it("uses valid, unique EAN-13 barcodes", () => {
    expect(ean13("400638133393")).toBe("4006381333931"); // a real-world example
    expect(new Set(catalog.map((i) => i.gtin)).size).toBe(catalog.length);
    for (const { gtin } of catalog) expect(ean13(gtin.slice(0, 12))).toBe(gtin);
  });
});

describe("demo pricing", () => {
  const day = 20_805;

  it("is deterministic: same shop, product and day, same offer", () => {
    expect(offerFor("megamart", catalog[0]!, day)).toEqual(offerFor("megamart", catalog[0]!, day));
  });

  it("keeps prices near the recommended price and ending in 9", () => {
    for (const shop of Object.keys(profiles) as (keyof typeof profiles)[]) {
      for (const { item, offer } of shopOffers(shop, day)) {
        expect(offer.price / item.rrp).toBeGreaterThan(0.6);
        expect(offer.price / item.rrp).toBeLessThan(1.15);
        expect(offer.price % 10).toBe(9);
        expect(offer.price).toBeLessThanOrEqual(offer.listPrice);
      }
    }
  });

  it("changes prices now and then, not every day", () => {
    const prices = Array.from({ length: 60 }, (_, d) => offerFor("techzone", catalog[3]!, day + d)!.price);
    const changes = prices.filter((p, i) => i > 0 && p !== prices[i - 1]).length;
    expect(changes).toBeGreaterThan(2);
    expect(changes).toBeLessThan(30);
  });

  it("gives each shop a different range", () => {
    expect(shopOffers("techzone", day)).toHaveLength(catalog.length);
    expect(shopOffers("gadgetly", day).length).toBeLessThan(catalog.length);
  });
});
