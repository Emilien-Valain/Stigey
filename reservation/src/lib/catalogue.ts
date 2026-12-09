// Logique pure du catalogue (Catégories → Prestations) : sans I/O, partagée
// entre le site public et l'espace praticienne. Voir CONTEXT.md : Catégorie.

import { prixReduitCentimes, type PromotionEnCours } from "@/lib/promotion/types";

export type Groupe<C extends { id: string }, P extends { categorieId: string }> = {
  categorie: C;
  prestations: P[];
};

// L'ordre des entrées est celui de la praticienne (déjà trié côté données) :
// on le conserve tel quel, on ne retrie jamais ici.
export function grouperParCategorie<C extends { id: string }, P extends { categorieId: string }>(
  categories: C[],
  prestations: P[],
  options: { masquerVides?: boolean } = {},
): Groupe<C, P>[] {
  const groupes = categories.map((categorie) => ({
    categorie,
    prestations: prestations.filter((p) => p.categorieId === categorie.id),
  }));
  return options.masquerVides ? groupes.filter((g) => g.prestations.length > 0) : groupes;
}

// Déplace `id` d'un cran dans `ordre` (nouvelle liste, l'entrée n'est pas
// modifiée). Aux extrémités ou pour un id inconnu, l'ordre est inchangé.
export function deplacer(ordre: string[], id: string, sens: "haut" | "bas"): string[] {
  const index = ordre.indexOf(id);
  const cible = sens === "haut" ? index - 1 : index + 1;
  if (index === -1 || cible < 0 || cible >= ordre.length) return [...ordre];
  const suite = [...ordre];
  [suite[index], suite[cible]] = [suite[cible], suite[index]];
  return suite;
}

// ---------------------------------------------------------------- Variantes
// Voir CONTEXT.md : Variante. Une Prestation est soit simple (durée et prix
// propres), soit à variantes (≥ 2 Variantes actives, durée et prix propres nuls) ;
// la cliente choisit alors exactement une Variante.

export type Tarif = { dureeMinutes: number; prixCentimes: number };

type PrestationTarifee = {
  dureeMinutes: number | null;
  prixCentimes: number | null;
  variantes: (Tarif & { id: string })[];
};

// Durée et prix effectivement réservés : ceux de la Variante choisie, ou ceux
// de la Prestation si elle est simple. `undefined` si la sélection est
// incohérente (variante manquante, inconnue, ou donnée à une Prestation simple).
export function tarifDe(prestation: PrestationTarifee, varianteId?: string | null): Tarif | undefined {
  if (prestation.variantes.length > 0) {
    return prestation.variantes.find((v) => v.id === varianteId);
  }
  if (varianteId || prestation.dureeMinutes === null || prestation.prixCentimes === null) {
    return undefined;
  }
  return { dureeMinutes: prestation.dureeMinutes, prixCentimes: prestation.prixCentimes };
}

export type ResumeTarifs = { duree: string; prix: string };

// Libellés d'une carte de Prestation, toujours au format « durée · prix » :
// simple -> « 1 h » / « 60 € » ; à variantes -> « 1 h – 1 h 30 » / « à partir de 40 € ».
export function resumeTarifs(
  prestation: PrestationTarifee,
  formaterDuree: (minutes: number) => string,
  formaterPrix: (centimes: number) => string,
): ResumeTarifs {
  const tarifs: Tarif[] =
    prestation.variantes.length > 0
      ? prestation.variantes
      : prestation.dureeMinutes !== null && prestation.prixCentimes !== null
        ? [{ dureeMinutes: prestation.dureeMinutes, prixCentimes: prestation.prixCentimes }]
        : [];
  if (tarifs.length === 0) return { duree: "", prix: "" };

  const durees = tarifs.map((t) => t.dureeMinutes);
  const prix = tarifs.map((t) => t.prixCentimes);
  const dureeMin = Math.min(...durees);
  const dureeMax = Math.max(...durees);
  const prixMin = Math.min(...prix);
  const prixMax = Math.max(...prix);

  return {
    duree:
      dureeMin === dureeMax
        ? formaterDuree(dureeMin)
        : `${formaterDuree(dureeMin)} – ${formaterDuree(dureeMax)}`,
    prix: prixMin === prixMax ? formaterPrix(prixMin) : `à partir de ${formaterPrix(prixMin)}`,
  };
}

// --------------------------------------------------------------- Promotions
// Voir CONTEXT.md : Promotion et ADR-0013. Le prix du jour est calculé en base
// (prix_du_jour) ; ici, la même règle sert uniquement à l'affichage.

type PromotionPourcentage = Pick<PromotionEnCours, "pourcentage"> | null | undefined;

// Prix du jour d'un tarif : réduit (euro inférieur) s'il y a une promotion.
export function prixDuJourCentimes(prixCentimes: number, promotion: PromotionPourcentage): number {
  return promotion ? prixReduitCentimes(prixCentimes, promotion.pourcentage) : prixCentimes;
}

// Libellé de prix découpé pour l'affichage : « à partir de » + prix barré + prix
// du jour. `prixInitial` est null sans promotion (rien à barrer).
export type PrixAffiche = {
  prefixe: string | null;
  prix: string;
  prixInitial: string | null;
};

// Prix d'un tarif précis (Prestation simple, Variante, Variante choisie).
export function prixAfficheTarif(
  prixCentimes: number,
  promotion: PromotionPourcentage,
  formaterPrix: (centimes: number) => string,
): PrixAffiche {
  const duJour = prixDuJourCentimes(prixCentimes, promotion);
  return {
    prefixe: null,
    prix: formaterPrix(duJour),
    prixInitial: duJour === prixCentimes ? null : formaterPrix(prixCentimes),
  };
}

// Prix d'une carte de Prestation : comme resumeTarifs, « à partir de » le plus
// petit tarif quand les Variantes ont des prix différents. La réduction garde
// l'ordre des prix : le moins cher reste le moins cher une fois réduit.
export function prixAffichePrestation(
  prestation: PrestationTarifee,
  promotion: PromotionPourcentage,
  formaterPrix: (centimes: number) => string,
): PrixAffiche | null {
  const prix =
    prestation.variantes.length > 0
      ? prestation.variantes.map((v) => v.prixCentimes)
      : prestation.prixCentimes !== null
        ? [prestation.prixCentimes]
        : [];
  if (prix.length === 0) return null;
  const min = Math.min(...prix);
  return {
    ...prixAfficheTarif(min, promotion, formaterPrix),
    prefixe: min === Math.max(...prix) ? null : "à partir de",
  };
}

const MOIS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

// « 2027-01-31 » -> « 31 janvier », « 2027-02-01 » -> « 1er février ». Date
// pure, sans fuseau : pas de décalage d'un jour selon le navigateur.
export function jourMoisLabel(iso: string): string {
  const [, mois, jour] = iso.split("-").map(Number);
  return `${jour === 1 ? "1er" : jour} ${MOIS[mois - 1]}`;
}

// Pastille : « -20 % jusqu'au 31 janvier », préfixée du nom s'il est public
// (« Offre de janvier · -20 % jusqu'au 31 janvier »).
export function pastillePromotion(
  promotion: Pick<PromotionEnCours, "pourcentage" | "fin" | "nom">,
): string {
  const offre = `-${promotion.pourcentage} % jusqu'au ${jourMoisLabel(promotion.fin)}`;
  return promotion.nom ? `${promotion.nom} · ${offre}` : offre;
}
