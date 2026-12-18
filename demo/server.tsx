import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { Child, FC } from "hono/jsx";
import { catalog, fullName, slug } from "./catalog.js";
import { type Offer, dayOf, offerFor, shopOffers } from "./pricing.js";

// Three fake competitor shops on one local server, built the three ways real shops are:
//
//   /techzone   classic server-rendered HTML         → scraped with CSS selectors
//   /megamart   HTML with schema.org JSON-LD data    → scraped from the structured data
//   /gadgetly   JavaScript app over a private API    → needs a real browser (Playwright)
//
// They sell overlapping products (same barcodes) at different prices, which is what a
// competitor-price monitor is for. Like real shops, they sometimes rate-limit (429).
//
//   npm run demo                          → http://localhost:4200
//   DEMO_DAY_MINUTES=1 npm run demo       → a new "day" of prices every minute

const PORT = Number(process.env.DEMO_PORT ?? 4200);
const DAY_MINUTES = Number(process.env.DEMO_DAY_MINUTES ?? 1440);
const FAILURE_RATE = Number(process.env.DEMO_FAILURE_RATE ?? 0.05);
const SECRET = randomBytes(16);

// In fast mode, days tick by quickly but start from today, so live prices continue
// straight on from seeded history.
const startedAt = Date.now();
const startDay = dayOf(new Date(startedAt));
const today = () => startDay + Math.floor((Date.now() - startedAt) / (DAY_MINUTES * 60_000));

const app = new Hono();

app.get("/", (c) =>
  c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Demo shops</title>
        <style>{"body{font:16px/1.6 system-ui,sans-serif;max-width:560px;margin:80px auto;padding:0 24px;color:#222}a{color:#0a58ca}"}</style>
      </head>
      <body>
        <h1>Demo shops</h1>
        <p>Local test shops for the price monitor. Day {today()}.</p>
        <ul>
          <li><a href="/techzone/catalog">TechZone</a>: server-rendered HTML</li>
          <li><a href="/megamart/products">MegaMart</a>: HTML with JSON-LD product data</li>
          <li><a href="/gadgetly/">Gadgetly</a>: JavaScript app with a private API</li>
        </ul>
      </body>
    </html>,
  ),
);

// Rate limiting on the HTML shops, the way a real site might do it.
const rateLimit = createMiddleware(async (c, next) => {
  if (Math.random() < FAILURE_RATE) {
    c.header("Retry-After", "1");
    return c.text("Too many requests", 429);
  }
  await next();
});
app.use("/techzone/*", rateLimit);
app.use("/megamart/*", rateLimit);

const gel = (n: number) => `₾${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const gelEu = (n: number) => `${n.toLocaleString("de-DE", { minimumFractionDigits: 2 }).replace(/\./g, " ")} ₾`;

// TechZone: plain HTML, 12 products a page

const TechZone: FC<{ title: string; children?: Child }> = ({ title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <title>{title} | TechZone</title>
      <style>{`
        body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#f4f5f7;color:#1c1e21}
        .top{background:#0f6b73;color:#fff;padding:14px 40px;font-weight:800;letter-spacing:-.02em;font-size:20px}
        main{max-width:1120px;margin:28px auto;padding:0 24px}
        .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
        .tile{background:#fff;border-radius:10px;padding:16px;display:flex;flex-direction:column;gap:6px}
        .tile__name{color:inherit;font-weight:600;text-decoration:none;min-height:44px}
        .tile__brand,.tile__cat{color:#6b7280;font-size:13px}
        .tile__price ins{text-decoration:none;font-size:20px;font-weight:800}
        .tile__price del{color:#9ca3af;margin-left:8px;font-size:13px}
        .badge{font-size:12px;font-weight:600}.badge--stock{color:#15803d}.badge--soldout{color:#b91c1c}
        .pager{display:flex;justify-content:space-between;margin:24px 0}
        .pager a{color:#0f6b73;font-weight:600}
      `}</style>
    </head>
    <body>
      <div class="top">TechZone</div>
      <main>{children}</main>
    </body>
  </html>
);

const TechZonePrice: FC<{ offer: Offer }> = ({ offer }) => (
  <div class="tile__price">
    <ins>{gel(offer.price)}</ins>
    {offer.onSale && <del>{gel(offer.listPrice)}</del>}
  </div>
);

app.get("/techzone", (c) => c.redirect("/techzone/catalog"));

app.get("/techzone/catalog", (c) => {
  const perPage = 12;
  const offers = shopOffers("techzone", today());
  const pages = Math.ceil(offers.length / perPage);
  const page = Math.min(pages, Math.max(1, Number(c.req.query("page") ?? 1)));

  return c.html(
    <TechZone title="All products">
      <h1>All products</h1>
      <div class="grid">
        {offers.slice((page - 1) * perPage, page * perPage).map(({ item, offer }) => (
          <article class="tile" data-ean={item.gtin}>
            <a class="tile__name" href={`/techzone/item/${item.gtin}`}>
              {fullName(item)}
            </a>
            <div class="tile__brand">{item.brand}</div>
            <div class="tile__cat">{item.category}</div>
            <TechZonePrice offer={offer} />
            <span class={offer.inStock ? "badge badge--stock" : "badge badge--soldout"}>{offer.inStock ? "In stock" : "Sold out"}</span>
          </article>
        ))}
      </div>
      <nav class="pager">
        <span>
          Page {page} of {pages}
        </span>
        {page < pages && (
          <a class="pager__next" href={`/techzone/catalog?page=${page + 1}`}>
            Next →
          </a>
        )}
      </nav>
    </TechZone>,
  );
});

app.get("/techzone/item/:gtin", (c) => {
  const item = catalog.find((i) => i.gtin === c.req.param("gtin"));
  const offer = item && offerFor("techzone", item, today());
  if (!item || !offer) return c.notFound();
  return c.html(
    <TechZone title={fullName(item)}>
      <h1>{fullName(item)}</h1>
      <TechZonePrice offer={offer} />
      <p>EAN {item.gtin}</p>
    </TechZone>,
  );
});

// MegaMart: prices for people in the HTML, prices for machines in JSON-LD

const MEGAMART_PAGE = 15;

app.get("/megamart", (c) => c.redirect("/megamart/products"));

app.get("/megamart/products", (c) => {
  const offers = shopOffers("megamart", today());
  const offset = Math.max(0, Number(c.req.query("offset") ?? 0));
  const slice = offers.slice(offset, offset + MEGAMART_PAGE);
  const next = offset + MEGAMART_PAGE < offers.length ? `/megamart/products?offset=${offset + MEGAMART_PAGE}` : undefined;
  const origin = new URL(c.req.url).origin;

  const structured = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: slice.map(({ item, offer }, i) => ({
      "@type": "ListItem",
      position: offset + i + 1,
      item: {
        "@type": "Product",
        name: fullName(item),
        brand: { "@type": "Brand", name: item.brand },
        category: item.category,
        gtin13: item.gtin,
        sku: `MM-${item.gtin.slice(-6)}`,
        url: `${origin}/megamart/p/${slug(item)}`,
        offers: {
          "@type": "Offer",
          price: offer.price.toFixed(2),
          priceCurrency: "GEL",
          availability: offer.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        },
      },
    })),
  };

  return c.html(
    <html lang="ka">
      <head>
        <meta charset="utf-8" />
        <title>Electronics | MegaMart</title>
        {next && <link rel="next" href={next} />}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structured) }} />
        <style>{`
          body{margin:0;font:14px/1.45 Georgia,serif;background:#fffdf5;color:#222}
          header{background:#1f3a93;color:#ffd400;padding:18px 40px;font:700 24px/1 system-ui,sans-serif}
          main{max-width:900px;margin:24px auto;padding:0 24px}
          .row{display:grid;grid-template-columns:1fr 160px 110px;padding:12px 0;border-bottom:1px solid #e8e2cc}
          .row b{font-family:system-ui,sans-serif}.amount{font:700 18px system-ui,sans-serif;color:#1f3a93}
          .na{color:#a33}.more{display:inline-block;margin:20px 0;color:#1f3a93}
        `}</style>
      </head>
      <body>
        <header>MegaMart</header>
        <main>
          {slice.map(({ item, offer }) => (
            <div class="row">
              <span>
                <b>{fullName(item)}</b>
                <br />
                {item.category}
              </span>
              <span class="amount">{gelEu(offer.price)}</span>
              <span class={offer.inStock ? "" : "na"}>{offer.inStock ? "მარაგშია" : "ამოიწურა"}</span>
            </div>
          ))}
          {next && (
            <a class="more" href={next}>
              მეტის ნახვა
            </a>
          )}
        </main>
      </body>
    </html>,
  );
});

app.get("/megamart/p/:slug", (c) => {
  const item = catalog.find((i) => slug(i) === c.req.param("slug"));
  const offer = item && offerFor("megamart", item, today());
  if (!item || !offer) return c.notFound();
  return c.html(
    <html lang="ka">
      <body>
        <h1>{fullName(item)}</h1>
        <p>{gelEu(offer.price)}</p>
      </body>
    </html>,
  );
});

// Gadgetly: an app shell; products come from an API that wants a page session
// The API only answers requests carrying a short-lived token that the page's script
// receives, so fetching it directly fails. A real browser runs the page and gets in.

const sign = (issued: number) => createHmac("sha256", SECRET).update(String(issued)).digest("base64url");
const newToken = () => {
  const issued = Date.now();
  return `${issued}.${sign(issued)}`;
};
function validToken(token: string | undefined) {
  const [issued, signature] = (token ?? "").split(".");
  if (!issued || !signature || Date.now() - Number(issued) > 10 * 60_000) return false;
  const expected = Buffer.from(sign(Number(issued)));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

app.get("/gadgetly", (c) => c.redirect("/gadgetly/"));

app.get("/gadgetly/", (c) =>
  c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>Gadgetly: tech deals daily</title>
        <style>{`
          body{margin:0;font:15px/1.5 ui-rounded,system-ui,sans-serif;background:#13111c;color:#eeeaf8}
          header{padding:20px 40px;font-weight:800;font-size:22px;background:#1e1b2b;color:#c6f24e;border-bottom:1px solid #2c2840}
          main{max-width:1080px;margin:28px auto;padding:0 24px}
          #grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
          .card{background:#1e1b2b;border-radius:16px;padding:18px}
          .card h3{margin:0 0 8px;font-size:15px}.now{font-size:22px;font-weight:800}
          .was{text-decoration:line-through;opacity:.5;margin-left:8px}.out{color:#f87171}
          #more{margin:24px auto;display:block;padding:12px 28px;border-radius:99px;border:0;background:#c6f24e;color:#13111c;font-weight:700;cursor:pointer}
          #loading{opacity:.6}
        `}</style>
      </head>
      <body>
        <header>Gadgetly</header>
        <main>
          <p id="loading">Loading deals…</p>
          <div id="grid" />
          <button id="more" hidden>
            Show more
          </button>
        </main>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              const session = ${JSON.stringify(newToken())};
              let page = 0;
              async function load() {
                page += 1;
                const res = await fetch("/gadgetly/api/catalog?page=" + page, { headers: { "x-session": session } });
                const data = await res.json();
                document.getElementById("loading").remove?.();
                const grid = document.getElementById("grid");
                for (const p of data.items) {
                  const card = document.createElement("div");
                  card.className = "card";
                  card.innerHTML = "<h3></h3><span class=now></span>" + (p.compareAt ? "<span class=was></span>" : "") + "<p></p>";
                  card.querySelector("h3").textContent = p.title;
                  card.querySelector(".now").textContent = p.price.formatted;
                  if (p.compareAt) card.querySelector(".was").textContent = p.compareAt.formatted;
                  const stock = card.querySelector("p");
                  stock.textContent = p.stock === "in_stock" ? "Ready to ship" : "Sold out";
                  if (p.stock !== "in_stock") stock.className = "out";
                  grid.append(card);
                }
                document.getElementById("more").hidden = page >= data.pages;
              }
              document.getElementById("more").addEventListener("click", load);
              setTimeout(load, 300);
            `,
          }}
        />
      </body>
    </html>,
  ),
);

app.get("/gadgetly/api/catalog", (c) => {
  if (!validToken(c.req.header("x-session"))) return c.json({ error: "Session expired" }, 401);
  const perPage = 9;
  const offers = shopOffers("gadgetly", today());
  const pages = Math.ceil(offers.length / perPage);
  const page = Math.min(pages, Math.max(1, Number(c.req.query("page") ?? 1)));
  const money = (n: number) => ({ amount: Math.round(n * 100), currency: "GEL", formatted: `${Math.round(n).toLocaleString("en-US")} ₾` });

  return c.json({
    page,
    pages,
    items: offers.slice((page - 1) * perPage, page * perPage).map(({ item, offer }) => ({
      id: `GDG-${item.gtin.slice(-5)}`,
      title: fullName(item),
      brand: item.brand,
      ean: item.gtin,
      category: item.category,
      price: money(offer.price),
      compareAt: offer.onSale ? money(offer.listPrice) : null,
      stock: offer.inStock ? "in_stock" : "sold_out",
      href: `/gadgetly/p/${slug(item)}`,
    })),
  });
});

serve({ fetch: app.fetch, port: PORT }, () => {
  const pace = DAY_MINUTES === 1440 ? "prices change daily" : `a new day of prices every ${DAY_MINUTES} min`;
  console.log(`Demo shops on http://localhost:${PORT} (${pace}, ${FAILURE_RATE * 100}% of requests rate-limited)`);
});

