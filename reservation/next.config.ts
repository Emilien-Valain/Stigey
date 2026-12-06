import type { NextConfig } from "next";

// Fond et police du PDF de Carte cadeau, lus avec fs au runtime
// (src/lib/carte-cadeau/pdf.ts) : le file tracing ne les voit pas tout seul.
const MODELE_CARTE_CADEAU = ["./src/lib/carte-cadeau/modele/**/*"];

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/stripe/webhook": MODELE_CARTE_CADEAU,
    "/admin/cartes-cadeaux": MODELE_CARTE_CADEAU,
    "/admin/cartes-cadeaux/**": MODELE_CARTE_CADEAU,
  },
};

export default nextConfig;
