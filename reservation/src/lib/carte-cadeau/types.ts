// Contrats partagés de la Carte cadeau (voir CONTEXT.md et ADR-0011).
// L'état n'est jamais stocké : il est calculé par la vue cartes_cadeaux_etat.

export type EtatCarte = "valide" | "utilisee" | "expiree" | "remboursee";

export type OrigineCarte = "en_ligne" | "salon";

export type CarteCadeau = {
  id: string;
  numero: string; // "STG-7K4P"
  prestationId: string;
  varianteId: string | null;
  soinNom: string; // figé à l'achat
  dureeMinutes: number; // figée à l'achat
  prixCentimes: number; // prix payé (réduit si promotion)
  // Promotion appliquée à l'achat (ADR-0013), figée ; null sinon.
  prixInitialCentimes: number | null;
  promotionId: string | null;
  promotionNom: string | null;
  promotionCode: string | null; // Code promo (ADR-0016)
  acheteurNom: string;
  acheteurEmail: string | null;
  acheteurTelephone: string | null;
  beneficiaireNom: string;
  offertPar: string;
  valableJusquAu: string; // "YYYY-MM-DD"
  origine: OrigineCarte;
  etat: EtatCarte;
  reservationId: string | null; // Réservation active liée, s'il y en a
  createdAt: string;
  envoyeeLe: string | null; // dernier email de la carte accepté par Resend
};

// Ce qui est imprimé sur le PDF.
export type CartePourPdf = Pick<
  CarteCadeau,
  "numero" | "soinNom" | "beneficiaireNom" | "offertPar" | "valableJusquAu"
>;

// Formulaire d'achat (public) et de vente au salon (admin).
export type AchatCarteInput = {
  prestationId: string;
  varianteId: string | null;
  acheteurNom: string;
  acheteurEmail: string;
  acheteurTelephone: string | null;
  beneficiaireNom: string;
  offertPar: string;
  cgvAcceptees: boolean;
  // Code promo saisi (ADR-0016) ; le client = l'acheteur.
  code?: string | null;
};
