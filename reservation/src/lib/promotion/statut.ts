import type { StatutPromotion } from "./types";

// Statut d'une promotion au jour donné (jour de Paris, "YYYY-MM-DD") : début
// et fin sont inclus, comme dans prix_du_jour(). Les dates ISO se comparent
// comme des chaînes.
export function statutPromotion(
  promo: { debut: string; fin: string },
  aujourdhuiParis: string,
): StatutPromotion {
  if (aujourdhuiParis < promo.debut) return "a_venir";
  if (aujourdhuiParis > promo.fin) return "terminee";
  return "en_cours";
}
