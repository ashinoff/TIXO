import type { Metadata } from "next";
import { availableVariants, productImages, type Product } from "./catalog";
import { photoUrl } from "./photo-url";

export const SITE_URL = "https://www.tixocandle.ru";
export const SITE_NAME = "TIXO";
export const SITE_ALTERNATE_NAMES = ["ТИХО", "TIXO Candles & Home", "TIXO Candle"];
export const INSTAGRAM_URL = "https://www.instagram.com/_ti.xo_/";
export const SITE_LOGO = `${SITE_URL}/favicon.svg`;
export const SITE_TITLE = "Свечи ТИХО (TIXO) — ароматические свечи ручной работы";
export const SITE_DESCRIPTION = "ТИХО (TIXO Candles & Home) — бренд ароматических свечей ручной работы. Соевый воск, авторские ароматы и скульптурные гипсовые формы. Каталог свечей для дома и в подарок.";
export const SITE_IMAGE = `${SITE_URL}/assets/hero-real-candle.webp`;

const letters: Record<string, string> = Object.fromEntries([
  ["а","a"],["б","b"],["в","v"],["г","g"],["д","d"],["е","e"],["ё","yo"],["ж","zh"],["з","z"],["и","i"],["й","y"],["к","k"],["л","l"],["м","m"],["н","n"],["о","o"],["п","p"],["р","r"],["с","s"],["т","t"],["у","u"],["ф","f"],["х","kh"],["ц","ts"],["ч","ch"],["ш","sh"],["щ","shch"],["ъ",""],["ы","y"],["ь",""],["э","e"],["ю","yu"],["я","ya"],
]);

export function productSlug(product: Product): string {
  const words = [product.name, product.color?.name, product.scent?.name].filter(Boolean).join(" ").toLowerCase();
  const slug = [...words].map(letter => letters[letter] ?? letter).join("").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 110).replace(/-$/, "");
  return `${slug || "svecha"}-${product.id}`;
}
export const productPath = (product: Product) => `/candles/${productSlug(product)}`;
export function productIdFromSlug(slug: string): number | null {
  const match = /^[a-z0-9]+(?:-[a-z0-9]+)*-([1-9]\d*)$/.exec(slug);
  const id = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(id) ? id : null;
}
export function productTitle(product: Product): string {
  return [product.name, product.color?.name, product.scent?.name, product.volumeMl ? `${product.volumeMl} мл` : null].filter(Boolean).join(" · ");
}
export function productDescription(product: Product): string {
  return [`Свеча ${productTitle(product)} ручной работы.`, product.notes.trim(), "Мастерская ТИХО (TIXO)."].filter(Boolean).join(" ");
}
function resolveImage(image?: string | null): string | null {
  if (!image) return null;
  try {
    const url = new URL(photoUrl(image, 1600), SITE_URL);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
}
export function absoluteImage(image?: string | null): string {
  return resolveImage(image) ?? SITE_IMAGE;
}
/** Only real, distinct catalogue images; never insert a generic fallback into product markup. */
export function productImageUrls(product: Product): string[] {
  return [...new Set(productImages(product).map(resolveImage).filter((url): url is string => url !== null))];
}
export function pageMetadata(path: string, title: string, description: string, image = SITE_IMAGE): Metadata {
  return {
    title, description, alternates: { canonical: `${SITE_URL}${path}` },
    openGraph: { type: "website", locale: "ru_RU", siteName: SITE_NAME, url: `${SITE_URL}${path}`, title, description, images: [{ url: image, alt: title }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
export function productMetadata(product: Product): Metadata {
  return pageMetadata(productPath(product), `${productTitle(product)} — свеча ТИХО (TIXO)`, productDescription(product).slice(0, 200), absoluteImage(productImages(product)[0]));
}
export const organizationSchema = {
  "@context": "https://schema.org", "@type": "Organization", "@id": `${SITE_URL}/#organization`,
  name: "ТИХО", alternateName: [SITE_NAME, "TIXO Candles & Home", "TIXO Candle"], url: `${SITE_URL}/`,
  logo: SITE_LOGO, sameAs: [INSTAGRAM_URL],
};
export const websiteSchema = {
  "@context": "https://schema.org", "@type": "WebSite", "@id": `${SITE_URL}/#website`,
  name: SITE_NAME, alternateName: SITE_ALTERNATE_NAMES, url: `${SITE_URL}/`,
  publisher: { "@id": `${SITE_URL}/#organization` },
};
export function productSchema(product: Product) {
  const stock = product.hasVariants ? availableVariants(product).reduce((sum, variant) => sum + variant.stock, 0) : product.stock;
  const images = productImageUrls(product);
  return {
    "@context": "https://schema.org", "@type": "Product", "@id": `${SITE_URL}${productPath(product)}#product`,
    name: productTitle(product), description: productDescription(product), url: `${SITE_URL}${productPath(product)}`,
    sku: String(product.id), brand: { "@type": "Brand", name: "ТИХО", alternateName: SITE_NAME },
    ...(images.length ? { image: images } : {}),
    ...(product.color ? { color: product.color.name } : {}),
    offers: { "@type": "Offer", url: `${SITE_URL}${productPath(product)}`, priceCurrency: "RUB", price: product.price,
      availability: `https://schema.org/${stock > 0 ? "InStock" : "OutOfStock"}`, itemCondition: "https://schema.org/NewCondition", seller: { "@id": `${SITE_URL}/#organization`, "@type": "Organization", name: "ТИХО" } },
  };
}
/** Escaping '<' prevents authored catalogue text from closing a JSON-LD script. */
export const serializeSchema = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");
