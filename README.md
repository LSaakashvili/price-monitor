# Price Monitor

Competitor price monitoring for an online shop. It scrapes your store and your
competitors on a schedule, matches the same product across stores by barcode (EAN), and
shows where you are the cheapest, where you are being undercut and by how much. Price
changes raise alerts in the dashboard and on Telegram.

![Overview](docs/overview.png)

```
 competitor stores                                                         ┌─► dashboard (React)
 ─────────────────   scrapers               PostgreSQL                     │   live run progress (SSE)
 HTML pages      ──► Cheerio      ─┐                                       │
 JSON-LD data    ──► schema.org   ─┼─► snapshots ─► EAN matching ─► alerts ┼─► Telegram
 JS app + API    ──► Playwright   ─┘   (history)    price position         │
                     proxies · retries · rate limits                       └─► JSON API · CSV
```

## What it does

- **Cross-store comparison.** Listings are grouped by EAN, so "Sony WH-1000XM5" at three
  shops is one row with three prices. For every product you see your position (cheapest,
  matched, priciest), the gap to the cheapest competitor and the price spread.
- **Alerts with context.** Four kinds: *undercut* (a competitor went below your price),
  *target reached* (a watched product hit your target price), *back in stock* and
  *price drop* above a threshold. Each one is stored, shown in the dashboard and sent to
  Telegram, or to the console when Telegram isn't set up.
- **Price history and analytics.** Every run keeps a snapshot per listing. The dashboard
  charts each product's price per store over time and shows a price index per store
  against the market, the biggest movers and per-store volatility.
- **Live runs.** Start a scrape from the dashboard and watch it happen: per-store
  progress, pages, requests, retries and blocked responses, and the log as it streams in.
  Runs happen one at a time and also follow a cron schedule.
- **Three scraping methods**, one per demo shop, because real sites differ:

  | Store | How it is read |
  | --- | --- |
  | TechZone | Server-rendered HTML, parsed with CSS selectors (Cheerio). Follows "next page" links. |
  | MegaMart | schema.org JSON-LD embedded in the page, validated with zod. The visible page is in Georgian with European number formatting and is ignored. |
  | Gadgetly | A JavaScript app whose API needs a session token. A real browser (Playwright) loads the app, clicks "Show more" and captures the API responses. |

- **Resilient scraping.** Per-site rate limit, rotating user agents, retries with
  exponential backoff that honour `Retry-After`, block-page detection, and an optional
  proxy pool that rests proxies that keep failing. One store failing never stops the
  others.
- **No setup database.** Without `DATABASE_URL` it runs on an embedded PostgreSQL
  (PGlite). Point it at a real PostgreSQL in production; the SQL is the same.
- **Settings in the app.** Schedule, alert thresholds, which stores to scrape and which
  one is "yours" can be changed on the Settings page; environment variables are the
  defaults.

| Product page | Live run |
| --- | --- |
| ![Product page](docs/product.png) | ![Run details and log](docs/runs.png) |

## Quick start

Requires Node.js 22+.

```bash
npm install
npx playwright install chromium   # or set BROWSER_CHANNEL=msedge / chrome in .env

npm run seed                      # 90 days of price history, so the charts aren't empty
npm run dev                       # demo shops + API + dashboard → http://localhost:5173
```

`npm run dev` starts three processes: the demo shops on :4200, the API on :4100 and the
Vite dev server on :5173. Press **Run now** in the dashboard to scrape the shops live.

The embedded database can be opened by one process at a time, so run `seed`, `scrape` and
`export` from the command line while the server is stopped (or use the dashboard: with an
empty database it offers to import the demo history itself). With `DATABASE_URL` set there
is no such limit.

The demo shops move prices once a day. To see changes between runs within minutes, start
them with a shorter day: `DEMO_DAY_MINUTES=1 npm run demo`.

Production build, served from a single port:

```bash
npm run build
npm run demo      # in another terminal, if you're scraping the demo shops
npm start         # http://localhost:4100
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Demo shops, API (with reload) and dashboard together. |
| `npm run demo` | The three demo shops only, on port 4200. |
| `npm run serve -- [--port <n>] [--no-schedule] [--now]` | API + built dashboard, with scheduled runs. |
| `npm run scrape -- [-s <ids...>] [-p <pages>] [--no-alerts]` | One run from the command line. |
| `npm run seed -- [-d <days>] [--reset]` | Generate price history from the demo shops' pricing model. |
| `npx tsx src/cli.ts stores` | List the stores the monitor knows. |
| `npx tsx src/cli.ts export [-o file.csv]` | Full price history as CSV. |
| `npm run db:migrate` | Apply migrations (also done automatically on start). |
| `npm run typecheck` / `npm test` | Type check server and web; run the test suites. |

## Configuration

Environment variables, optionally from `.env` (see [`.env.example`](.env.example)).

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | – | PostgreSQL connection string. Empty = embedded database in `DATA_DIR`. |
| `DATA_DIR` | `./data` | Where the embedded database lives. |
| `STORES` | `techzone,megamart,gadgetly` | Stores to scrape, by id. |
| `HOME_STORE` | `techzone` | Your store, compared against the rest. Empty turns comparison off. |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | – | Where alerts are sent. |
| `ALERT_MIN_DROP_PERCENT` | `5` | Smallest price drop that raises an alert. |
| `SCHEDULE` | `0 8 * * *` | Cron expression for scheduled runs. |
| `PROXIES` | – | Comma-separated proxy URLs, used in rotation. |
| `REQUEST_DELAY_MS` | `1000` | Minimum pause between requests to the same site. |
| `BROWSER_CHANNEL` | – | Use an installed `msedge` or `chrome` instead of Playwright's Chromium. |
| `PORT` | `4100` | API and dashboard port. |
| `DEMO_URL` | `http://localhost:4200` | Where the demo shops run. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. |

The `STORES`, `HOME_STORE`, `SCHEDULE` and `ALERT_MIN_DROP_PERCENT` values are defaults:
whatever is saved on the Settings page takes precedence.

## API

All JSON unless noted. Types are in [`src/shared/api.ts`](src/shared/api.ts), shared
with the dashboard.

| Endpoint | Returns |
| --- | --- |
| `GET /api/meta` | Stores, categories, whether a run is in progress, next scheduled run. |
| `GET /api/overview` | KPIs, price index per store, biggest movers, recent alerts. |
| `GET /api/products?q=&category=&store=&status=&sort=` | Every product with its offers and position. `status`: `undercut`, `cheapest`, `watched`, `drops`, `unavailable`. |
| `GET /api/products/:key` | One product: offers, history per store, stats, alerts. |
| `PUT /api/products/:key/watch` · `DELETE` | Watch a product with a target price (`{ "targetCents": 129900 }`). |
| `GET /api/alerts?kind=&before=&limit=` | Alert feed, newest first: `{ items, nextBefore, counts }`. Pass `nextBefore` as `before` for the next page. |
| `GET /api/runs?before=&limit=` | Run history with per-store stats, paged like alerts. |
| `GET /api/runs/:id` | One run with its full log. |
| `POST /api/runs` | Start a run (`202`), or `409` if one is already running. Body: `{ "stores": [...] }`, optional. |
| `GET /api/runs/live` | Server-sent events: progress, log lines and results of the current run. |
| `GET /api/stores` | Health per store: success rate, duration, last error. |
| `GET /api/settings` · `PUT` | Current settings; partial updates are validated. |
| `POST /api/settings/test-notification` | Send a test alert. |
| `POST /api/demo/history` | Import 90 days of demo history into an empty database (`409` otherwise). |
| `GET /api/export.csv` | Full price history as CSV. |

## Project layout

```
src/
  cli.ts              commands: serve, scrape, seed, export, stores, migrate
  config.ts           environment variables, validated with zod
  settings.ts         settings editable from the dashboard (stored in the database)
  pipeline.ts         one run: scrape stores in parallel → save snapshots → raise alerts
  changes.ts          what changed between two snapshots
  alerts.ts           which changes become alerts (pure, unit-tested)
  analytics.ts        price index, movers, volatility, daily best price (pure)
  notify.ts           Telegram / console delivery
  queries.ts          database reads
  scraping/           HTTP client, browser pool, proxy pool, price parsing
  stores/             one file per store
  server/             Hono app, run scheduler with live events, API service
  shared/api.ts       API types shared by server and dashboard
  db/                 Drizzle schema and connection
web/                  dashboard: React, TanStack Query, Tailwind, d3 charts
demo/                 the three demo shops, their catalogue and pricing model, the seeder
drizzle/              SQL migrations
tests/                vitest suites and saved page fixtures
```

## Adding a store

Create a file in `src/stores/`, export a `Store`, and list it in
[`src/stores/index.ts`](src/stores/index.ts). Nothing else in the pipeline changes.

```ts
export const myStore: Store = {
  id: "my-store",
  name: "My Store",
  engine: "http", // or "browser" for sites that need JavaScript
  method: "HTML · CSS selectors",
  homepage: () => "https://example.com",

  async scrape({ http, maxPages, progress }) {
    const all: ScrapedProduct[] = [];
    let url: string | undefined = "https://example.com/catalog";
    for (let page = 1; url && page <= maxPages; page++) {
      const { products, nextUrl } = parseListing(await http.getHtml(url), url);
      all.push(...products);
      progress({ pages: page, products: all.length });
      url = nextUrl;
    }
    return all;
  },
};
```

Return a `gtin` (EAN) when the store publishes one; that is what matches the listing
with the same product elsewhere. Keep the parsing in a pure `parseListing(html, url)`
function, save a real page to `tests/fixtures/` and test against it, so a layout change
on the site shows up as a failing test instead of silently wrong prices.

## Responsible scraping

The bundled stores are local demo shops and two public sites built for scraping practice
([books.toscrape.com](https://books.toscrape.com), [webscraper.io test sites](https://webscraper.io/test-sites)).
Before monitoring a real store, check its terms of service and `robots.txt`, keep the
request rate low and collect only public product data.

## License

[MIT](LICENSE)
