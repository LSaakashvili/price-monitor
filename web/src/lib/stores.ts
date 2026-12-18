import { useQuery } from "@tanstack/react-query";
import type { StoreInfo } from "../../../src/shared/api";
import { queries } from "./api";

// Store names and colours, available anywhere from the cached /api/meta response.

const fallbackColors = ["#9887ef", "#e24d8b", "#00a888", "#c29308", "#338ced"];

/** The CSS colour of a store. Known stores have a token in styles.css; others get a stable fallback. */
export function storeColor(id: string) {
  const known = ["techzone", "megamart", "gadgetly", "books-toscrape", "webscraper-laptops"];
  if (known.includes(id)) return `var(--color-store-${id})`;
  const hash = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return fallbackColors[hash % fallbackColors.length]!;
}

export function useStores() {
  const { data } = useQuery(queries.meta());
  const list: StoreInfo[] = data?.stores ?? [];
  const byId = new Map(list.map((s) => [s.id, s]));
  return {
    list,
    enabled: list.filter((s) => s.enabled),
    home: data?.homeStore ?? null,
    name: (id: string) => byId.get(id)?.name ?? id,
    get: (id: string) => byId.get(id),
  };
}
