import Stripe from "stripe";

// Client Stripe, côté serveur uniquement (Server Action et webhook) : la clé
// ne doit jamais atteindre le bundle client (pas de préfixe NEXT_PUBLIC_).
// En production, préférer une clé restreinte (rk_...) limitée à Checkout
// Sessions en écriture. Version d'API : celle épinglée par le SDK.
let client: Stripe | null = null;

export function getStripe(): Stripe {
  if (client) return client;
  const cle = process.env.STRIPE_SECRET_KEY;
  if (!cle) {
    throw new Error("STRIPE_SECRET_KEY manquante.");
  }
  client = new Stripe(cle, { appInfo: { name: "stigey-reservation" } });
  return client;
}

export function secretWebhook(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("STRIPE_WEBHOOK_SECRET manquante.");
  }
  return secret;
}

// Les champs d'AchatCarteInput voyagent dans les métadonnées de la session
// Checkout, du formulaire jusqu'au webhook (Stripe : 500 caractères par valeur).
export type MetadonneesCarte = {
  prestation_id: string;
  variante_id: string; // "" si pas de Variante
  acheteur_nom: string;
  acheteur_email: string;
  acheteur_telephone: string; // "" si absent
  beneficiaire_nom: string;
  offert_par: string;
};
