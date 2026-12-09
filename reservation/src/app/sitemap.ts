import type { MetadataRoute } from "next";
import { urlSite } from "@/lib/url-site";

// Pages publiques du site, soumises à Google Search Console.
const PAGES = [
  "",
  "/prestations",
  "/reservation",
  "/carte-cadeau",
  "/a-propos",
  "/contact",
  "/mentions-legales",
  "/confidentialite",
  "/cgv-cartes-cadeaux",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const site = urlSite();
  return PAGES.map((chemin) => ({ url: `${site}${chemin}` }));
}
