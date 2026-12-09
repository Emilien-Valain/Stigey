// URL absolue du site (emails, métadonnées, sitemap). SITE_URL en priorité,
// sinon le domaine de production fourni par Vercel, sinon le serveur de dev local.
export function urlSite(): string {
  const brute =
    process.env.SITE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000");
  return brute.replace(/\/+$/, "");
}
