// The products sold by the demo shops. All three shops draw from this one catalogue,
// which is what makes cross-store comparison possible: the same item carries the same
// barcode (EAN-13) everywhere, even though each shop names and prices it differently.

export type CatalogItem = {
  /** Barcode shared by every shop that sells the item. */
  gtin: string;
  brand: string;
  model: string;
  category: Category;
  /** Recommended retail price in GEL, the anchor every shop prices around. */
  rrp: number;
};

export const categories = ["TV & Audio", "Laptops", "Phones", "Gaming", "Home", "Wearables"] as const;
export type Category = (typeof categories)[number];

type Row = [brand: string, model: string, category: Category, rrp: number];

const rows: Row[] = [
  ["LG", '55" OLED evo C4 4K Smart TV', "TV & Audio", 3899],
  ["Samsung", '43" QLED Q60D 4K TV', "TV & Audio", 1549],
  ["Sony", '55" Bravia 7 Mini LED TV', "TV & Audio", 3299],
  ["TCL", '50" P755 4K Google TV', "TV & Audio", 1199],
  ["Sony", "WH-1000XM5 Wireless Headphones", "TV & Audio", 1099],
  ["Apple", "AirPods Pro 2 (USB-C)", "TV & Audio", 849],
  ["JBL", "Flip 6 Portable Speaker", "TV & Audio", 389],
  ["Bose", "QuietComfort Ultra Earbuds", "TV & Audio", 899],
  ["Sonos", "Era 100 Smart Speaker", "TV & Audio", 799],
  ["Apple", 'MacBook Air 13" M3, 16GB, 512GB', "Laptops", 4699],
  ["Lenovo", "ThinkPad X1 Carbon Gen 12", "Laptops", 5299],
  ["ASUS", "Vivobook 15 OLED", "Laptops", 1899],
  ["Dell", "XPS 14 Core Ultra 7", "Laptops", 5899],
  ["HP", "Pavilion 15, Ryzen 7", "Laptops", 1699],
  ["Acer", "Swift Go 14 OLED", "Laptops", 2299],
  ["Apple", "iPhone 16, 128GB", "Phones", 3149],
  ["Apple", "iPhone 16 Pro, 256GB", "Phones", 4699],
  ["Samsung", "Galaxy S25, 256GB", "Phones", 3099],
  ["Samsung", "Galaxy S24 FE, 256GB", "Phones", 2099],
  ["Google", "Pixel 9a, 128GB", "Phones", 1599],
  ["Xiaomi", "14T, 12GB, 256GB", "Phones", 1799],
  ["Nothing", "Phone (3a), 256GB", "Phones", 1199],
  ["Sony", "PlayStation 5 Slim Digital", "Gaming", 1699],
  ["Nintendo", "Switch OLED", "Gaming", 1049],
  ["Microsoft", "Xbox Series X, 1TB", "Gaming", 1799],
  ["Sony", "DualSense Wireless Controller", "Gaming", 229],
  ["Logitech", "G Pro X Superlight 2 Mouse", "Gaming", 449],
  ["Dyson", "V15 Detect Cordless Vacuum", "Home", 2449],
  ["De'Longhi", "Magnifica Evo Coffee Machine", "Home", 1299],
  ["Philips", "Airfryer XXL Connected", "Home", 749],
  ["Xiaomi", "Robot Vacuum S20+", "Home", 999],
  ["Nespresso", "Vertuo Next Coffee Maker", "Home", 399],
  ["Roborock", "Q7 Max Robot Vacuum", "Home", 1199],
  ["Apple", "Watch Series 10, 42mm", "Wearables", 1399],
  ["Garmin", "Forerunner 265", "Wearables", 1299],
  ["Samsung", "Galaxy Watch7, 44mm", "Wearables", 899],
];

export const catalog: CatalogItem[] = rows.map(([brand, model, category, rrp], i) => ({
  // 20–29 is the GS1 range for in-store numbers, so these can never clash with real barcodes.
  gtin: ean13(`2000000${String(i + 1).padStart(5, "0")}`),
  brand,
  model,
  category,
  rrp,
}));

export const fullName = (item: CatalogItem) => `${item.brand} ${item.model}`;

/** URL-friendly name, e.g. "sony-wh-1000xm5-wireless-headphones". */
export const slug = (item: CatalogItem) =>
  fullName(item)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Appends the EAN-13 check digit to a 12-digit number. */
export function ean13(digits12: string) {
  const sum = [...digits12].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return digits12 + ((10 - (sum % 10)) % 10);
}
