// Contrats partagés de la Promotion (voir CONTEXT.md et ADR-0013).
// Le prix du jour est calculé en base par prix_du_jour() ; prixReduitCentimes
// en est la copie exacte pour l'affichage.

export type StatutPromotion = "a_venir" | "en_cours" | "terminee";

export type Promotion = {
  id: string;
  nom: string;
  nomPublic: boolean; // affiche le nom sur le site
  pourcentage: number; // 1 à 90
  debut: string; // "YYYY-MM-DD", jour de Paris inclus
  fin: string; // "YYYY-MM-DD", jour de Paris inclus
  prestationIds: string[];
  // Code promo (ADR-0016) : nul = Promotion automatique, affichée sur le site.
  code: string | null;
  plafond: number | null; // nul = illimité
  uneFoisParClient: boolean;
};

// Formulaire de l'admin : sans id pour une création.
export type PromotionInput = Omit<Promotion, "id"> & { id?: string };

// Ce que le site public reçoit, par Prestation (RPC promotions_en_cours).
export type PromotionEnCours = {
  prestationId: string;
  pourcentage: number;
  fin: string; // "YYYY-MM-DD"
  nom: string | null; // seulement si la praticienne l'a rendu public
};

// Prix réduit, arrondi à l'euro inférieur (en faveur de la cliente) :
// 45 € à -15 % = 38,25 € → 38 €. Même règle que prix_du_jour() en SQL.
export function prixReduitCentimes(prixCentimes: number, pourcentage: number): number {
  return Math.floor((prixCentimes * (100 - pourcentage)) / 10000) * 100;
}
