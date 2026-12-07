import type { MetadataRoute } from "next";
import { listProducts } from "../lib/server/db";
import { productPath, productImageUrls, SITE_URL } from "../lib/seo";

export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const products = await listProducts();
  return [
    ...["/", "/privacy", "/consent"].map(path => ({ url: `${SITE_URL}${path}` })),
    ...products.map(product => ({
      url: `${SITE_URL}${productPath(product)}`,
      images: productImageUrls(product).filter(image => new URL(image).origin === SITE_URL),
    })),
  ];
}
