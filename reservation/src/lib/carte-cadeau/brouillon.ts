// Brouillon du formulaire d'achat d'une Carte cadeau, gardé dans l'onglet
// (sessionStorage) : on le retrouve en revenant d'une annulation sur Stripe.
// Effacé sur la page merci. Les CGV ne sont jamais reprises : on les recoche.

export const CLE_BROUILLON_CARTE = "stigey:carte-cadeau:brouillon";

export type BrouillonCarte = {
  acheteurNom: string;
  acheteurEmail: string;
  acheteurTelephone: string;
  beneficiaireNom: string;
  offertParSaisi: string | null;
};

export function lireBrouillonCarte(): Partial<BrouillonCarte> {
  try {
    const brut = window.sessionStorage.getItem(CLE_BROUILLON_CARTE);
    const valeur: unknown = brut ? JSON.parse(brut) : null;
    if (!valeur || typeof valeur !== "object") return {};
    const b = valeur as Record<string, unknown>;
    const texte = (v: unknown) => (typeof v === "string" ? v : undefined);
    return {
      acheteurNom: texte(b.acheteurNom),
      acheteurEmail: texte(b.acheteurEmail),
      acheteurTelephone: texte(b.acheteurTelephone),
      beneficiaireNom: texte(b.beneficiaireNom),
      offertParSaisi: b.offertParSaisi === null ? null : texte(b.offertParSaisi),
    };
  } catch {
    return {}; // sessionStorage indisponible (navigation privée stricte) ou JSON abîmé
  }
}

export function ecrireBrouillonCarte(brouillon: BrouillonCarte) {
  try {
    window.sessionStorage.setItem(CLE_BROUILLON_CARTE, JSON.stringify(brouillon));
  } catch {
    // Pas de brouillon : le formulaire marche quand même.
  }
}

export function effacerBrouillonCarte() {
  try {
    window.sessionStorage.removeItem(CLE_BROUILLON_CARTE);
  } catch {
    // Rien à effacer.
  }
}
