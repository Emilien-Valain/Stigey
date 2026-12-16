import { createHmac, timingSafeEqual } from "node:crypto";

// Webhook Resend (ADR-0015) : vérification de la signature et lecture de
// l'évènement `email.bounced`. Pur : testable sans réseau ni base.

// Écart toléré entre l'horodatage signé et l'horloge du serveur (anti-rejeu).
const TOLERANCE_SEC = 5 * 60;

// Signature Svix : HMAC-SHA256 de `${id}.${timestamp}.${corps}`, clé = secret
// `whsec_…` décodé en base64. L'en-tête `svix-signature` liste une ou
// plusieurs signatures « v1,<base64> » séparées par des espaces.
export function signatureResendValide(
  secret: string,
  entetes: { id: string | null; timestamp: string | null; signature: string | null },
  corps: string,
  maintenantSec = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = entetes;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(maintenantSec - ts) > TOLERANCE_SEC) return false;
  const cle = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const attendue = createHmac("sha256", cle).update(`${id}.${timestamp}.${corps}`).digest();
  return signature.split(" ").some((partie) => {
    const [version, sig] = partie.split(",");
    if (version !== "v1" || !sig) return false;
    const donnee = Buffer.from(sig, "base64");
    return donnee.length === attendue.length && timingSafeEqual(donnee, attendue);
  });
}

export type Rebond = {
  // Adresses en minuscules.
  destinataires: string[];
  expediteur: string;
  sujet: string;
  // Réponse du serveur destinataire.
  raison: string;
  // « Transient » chez Resend : filtre anti-spam, boîte pleine…
  temporaire: boolean;
  tags: Record<string, string>;
};

function texte(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

// Ne retient que `email.bounced` ; tout autre évènement ou corps malformé → null.
export function lireRebond(payload: unknown): Rebond | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, data } = payload as { type?: unknown; data?: unknown };
  if (type !== "email.bounced" || typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;

  const destinataires = (Array.isArray(d.to) ? d.to : [])
    .filter((a): a is string => typeof a === "string" && a.includes("@"))
    .map((a) => a.trim().toLowerCase());
  if (destinataires.length === 0) return null;

  const bounce = (typeof d.bounce === "object" && d.bounce !== null ? d.bounce : {}) as Record<string, unknown>;
  const tags: Record<string, string> = {};
  if (typeof d.tags === "object" && d.tags !== null && !Array.isArray(d.tags)) {
    for (const [cle, valeur] of Object.entries(d.tags)) {
      if (typeof valeur === "string") tags[cle] = valeur;
    }
  }

  return {
    destinataires,
    expediteur: texte(d.from, 320),
    sujet: texte(d.subject, 300),
    raison: texte(bounce.message, 1000),
    temporaire: texte(bounce.type, 40).toLowerCase() === "transient",
    tags,
  };
}

// Domaine d'une adresse, éventuellement de la forme « Nom <a@b.fr> ».
export function domaineDe(adresse: string): string {
  const email = adresse.match(/<([^>]+)>/)?.[1] ?? adresse;
  return email.split("@")[1]?.trim().toLowerCase() ?? "";
}
