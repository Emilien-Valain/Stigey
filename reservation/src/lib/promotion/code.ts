// Code promo (CONTEXT.md : Code promo ; ADR-0016). Les règles vivent en base
// (prix_avec_code) ; ici, les messages lisibles de ses raisons de refus.

export type RefusCode =
  | "code_inconnu"
  | "code_hors_soin"
  | "code_pas_commence"
  | "code_expire"
  | "code_epuise"
  | "code_deja_utilise"
  | "offre_en_cours_meilleure";

// Raisons que la praticienne peut passer outre (« Appliquer quand même ») :
// toutes sauf un code inconnu, et l'offre en cours meilleure qui n'est pas un
// refus.
export function refusContournable(refus: string | null): boolean {
  return refus !== null && refus !== "code_inconnu" && refus !== "offre_en_cours_meilleure";
}

export function messageRefusCode(refus: string | null | undefined, soinNom?: string): string {
  switch (refus) {
    case "code_inconnu":
      return "Ce code n'existe pas. Vérifiez l'orthographe.";
    case "code_hors_soin":
      return soinNom ? `Ce code ne s'applique pas au soin « ${soinNom} ».` : "Ce code ne s'applique pas à ce soin.";
    case "code_pas_commence":
      return "Ce code n'est pas encore valable.";
    case "code_expire":
      return "Ce code a expiré.";
    case "code_epuise":
      return "Ce code a déjà été utilisé le nombre de fois prévu.";
    case "code_deja_utilise":
      return "Ce code a déjà été utilisé avec cet email ou ce téléphone.";
    case "offre_en_cours_meilleure":
      return "L'offre en cours sur ce soin est déjà meilleure que ce code.";
    default:
      return "Ce code n'a pas pu être appliqué.";
  }
}

// Raison portée par l'erreur code_promo_refuse des RPC de création (detail).
export function refusDeLErreur(error: { message?: string; details?: string | null }): string | null {
  if (!(error.message ?? "").includes("code_promo_refuse")) return null;
  return error.details ?? "";
}

// Ce que la base renvoie pour un code saisi.
export type PrixAvecCode = {
  prix_centimes: number;
  prix_initial_centimes: number | null;
  promotion_id: string | null;
  pourcentage: number | null;
  code: string | null;
  refus: RefusCode | null;
};

// Résultat d'une vérification de code, pour les formulaires.
export type VerificationCode =
  | { ok: true; code: string; pourcentage: number; prixCentimes: number; prixInitialCentimes: number }
  | { ok: false; refus: string | null; message: string };

export function verificationDepuis(prix: PrixAvecCode, soinNom?: string): VerificationCode {
  if (prix.refus === null && prix.code !== null && prix.pourcentage !== null && prix.prix_initial_centimes !== null) {
    return {
      ok: true,
      code: prix.code,
      pourcentage: prix.pourcentage,
      prixCentimes: prix.prix_centimes,
      prixInitialCentimes: prix.prix_initial_centimes,
    };
  }
  return { ok: false, refus: prix.refus, message: messageRefusCode(prix.refus, soinNom) };
}

// Code et « Appliquer quand même » envoyés par un formulaire de l'admin.
export function lireCodeAdmin(brut: Record<string, unknown>): { code: string | null; forcer: boolean } {
  const code = typeof brut.code === "string" && codeBienForme(brut.code) ? brut.code.trim().toUpperCase() : null;
  return { code, forcer: code !== null && brut.forcerCode === true };
}

// Forme d'un code saisi : comme la contrainte en base, casse ignorée.
export function codeBienForme(code: string): boolean {
  return /^[A-Za-z0-9_-]{3,30}$/.test(code.trim());
}
