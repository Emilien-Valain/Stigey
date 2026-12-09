import type { MetadataRoute } from "next";
import { urlSite } from "@/lib/url-site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api", "/carte-cadeau/merci"],
    },
    sitemap: `${urlSite()}/sitemap.xml`,
  };
}
