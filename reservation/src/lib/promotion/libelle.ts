import { prixLabel } from "@/lib/format";
import { prixReduitCentimes } from "@/lib/promotion/types";

// Libellés de prix de l'admin quand une Promotion s'applique (ADR-0013).

// Prix figé d'une Réservation ou d'une Carte cadeau :
// « 32 € (au lieu de 40 €, Offre de janvier) ». Sans prix initial : « 32 € ».
// Promotion supprimée depuis : le prix initial reste, sans nom.
// Avec un Code promo (ADR-0016) : « 32 € (au lieu de 40 €, Instagram, code
// INSTA10) ».
export function prixFigeLabel(
  prixCentimes: number,
  prixInitialCentimes: number | null,
  promotionNom: string | null,
  code: string | null = null,
): string {
  const prix = prixLabel(prixCentimes);
  if (prixInitialCentimes === null) return prix;
  const details = [
    `au lieu de ${prixLabel(prixInitialCentimes)}`,
    promotionNom,
    code ? `code ${code}` : null,
  ].filter(Boolean);
  return `${prix} (${details.join(", ")})`;
}

// Prix du jour d'un soin, pour les formulaires de l'admin (réservation au
// salon, vente de carte) : « 32 € (au lieu de 40 €, -20 %) ».
export function prixDuJourLabel(prixCentimes: number, pourcentage: number | undefined): string {
  if (pourcentage === undefined) return prixLabel(prixCentimes);
  const reduit = prixReduitCentimes(prixCentimes, pourcentage);
  return `${prixLabel(reduit)} (au lieu de ${prixLabel(prixCentimes)}, -${pourcentage} %)`;
}
