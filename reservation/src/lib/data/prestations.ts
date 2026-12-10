import { createPublicClient } from "@/lib/supabase/public";
import { dureeLabel, prixLabel } from "@/lib/format";
import { resumeTarifs } from "@/lib/catalogue";
import type { PromotionEnCours } from "@/lib/promotion/types";
import type { Question } from "@/lib/questionnaire";

// Source unique pour Accueil, Prestations et le tunnel de Réservation
// (remplace l'ancien export statique de lib/prestations.ts).
// Voir CONTEXT.md : Variante. Choix obligatoire quand la Prestation en a.
export type Variante = {
  id: string;
  nom: string;
  duree: string;
  dureeMinutes: number;
  prix: string;
  prixCentimes: number;
};

export type Prestation = {
  id: string;
  nom: string;
  // Libellés de carte, toujours renseignés : « 1 h » / « 60 € » pour une
  // Prestation simple, « 1 h – 1 h 30 » / « à partir de 40 € » avec Variantes.
  duree: string;
  prix: string;
  // Tarif propre : null quand la Prestation a des Variantes (ce sont elles qui
  // portent durée et prix).
  dureeMinutes: number | null;
  prixCentimes: number | null;
  variantes: Variante[];
  accroche: string;
  description: string;
  descriptionMobile?: string;
  cible: string;
  categorieId: string;
  miseEnAvant: boolean;
  // Promotion en cours aujourd'hui (jour de Paris), ou null. `duree`, `prix`,
  // `prixCentimes` et les Variantes restent au tarif normal : le prix du jour
  // s'affiche avec prixAffichePrestation / prixAfficheTarif (lib/catalogue).
  promotion: PromotionEnCours | null;
  // Vendable en Carte cadeau (case cochée par défaut, voir CONTEXT.md : Offrable).
  offrable: boolean;
  image: string;
  // Questionnaire (ADR-0014), dans l'ordre de la praticienne ; vide = aucun.
  questions: Question[];
};

export type Categorie = {
  id: string;
  nom: string;
};

type VarianteRow = {
  id: string;
  nom: string;
  duree_minutes: number;
  prix_centimes: number;
};

type Row = {
  id: string;
  nom: string;
  duree_minutes: number | null;
  prix_centimes: number | null;
  variantes_prestations: VarianteRow[];
  questions_prestations: Question[];
  accroche: string;
  description: string;
  description_mobile: string | null;
  cible: string;
  categorie_id: string;
  mise_en_avant: boolean;
  offrable: boolean;
  image_url: string;
};

const COLONNES =
  "id, nom, duree_minutes, prix_centimes, accroche, description, description_mobile, cible, categorie_id, mise_en_avant, offrable, image_url, variantes_prestations(id, nom, duree_minutes, prix_centimes), questions_prestations(id, libelle, type, choix, obligatoire)";

function toVariante(row: VarianteRow): Variante {
  return {
    id: row.id,
    nom: row.nom,
    duree: dureeLabel(row.duree_minutes),
    dureeMinutes: row.duree_minutes,
    prix: prixLabel(row.prix_centimes),
    prixCentimes: row.prix_centimes,
  };
}

type PromotionRow = {
  prestation_id: string;
  pourcentage: number;
  fin: string;
  nom: string | null;
};

// Promotions en cours, par Prestation (au plus une : pas de chevauchement).
async function promotionsEnCours(
  supabase: ReturnType<typeof createPublicClient>,
): Promise<Map<string, PromotionEnCours>> {
  const { data, error } = await supabase.rpc("promotions_en_cours");
  if (error) throw error;
  return new Map(
    (data as PromotionRow[]).map((r) => [
      r.prestation_id,
      { prestationId: r.prestation_id, pourcentage: r.pourcentage, fin: r.fin, nom: r.nom },
    ]),
  );
}

function toPrestation(row: Row, promotions: Map<string, PromotionEnCours>): Prestation {
  const variantes = row.variantes_prestations.map(toVariante);
  const prestation = {
    dureeMinutes: row.duree_minutes,
    prixCentimes: row.prix_centimes,
    variantes,
  };
  const { duree, prix } = resumeTarifs(prestation, dureeLabel, prixLabel);
  return {
    id: row.id,
    nom: row.nom,
    duree,
    prix,
    ...prestation,
    accroche: row.accroche,
    description: row.description,
    descriptionMobile: row.description_mobile ?? undefined,
    cible: row.cible,
    categorieId: row.categorie_id,
    miseEnAvant: row.mise_en_avant,
    promotion: promotions.get(row.id) ?? null,
    offrable: row.offrable,
    image: row.image_url,
    questions: row.questions_prestations,
  };
}

export async function getPrestations(): Promise<Prestation[]> {
  const supabase = createPublicClient();
  const [{ data, error }, promotions] = await Promise.all([
    supabase
      .from("prestations")
      .select(COLONNES)
      .eq("actif", true)
      .eq("variantes_prestations.actif", true)
      .eq("questions_prestations.actif", true)
      .order("ordre", { ascending: true })
      .order("ordre", { ascending: true, referencedTable: "variantes_prestations" })
      .order("ordre", { ascending: true, referencedTable: "questions_prestations" }),
    promotionsEnCours(supabase),
  ]);

  if (error) throw error;
  return (data as unknown as Row[]).map((row) => toPrestation(row, promotions));
}

export async function getPrestation(id: string): Promise<Prestation | undefined> {
  const supabase = createPublicClient();
  const [{ data, error }, promotions] = await Promise.all([
    supabase
      .from("prestations")
      .select(COLONNES)
      .eq("id", id)
      .eq("actif", true)
      .eq("variantes_prestations.actif", true)
      .eq("questions_prestations.actif", true)
      .order("ordre", { ascending: true, referencedTable: "variantes_prestations" })
      .order("ordre", { ascending: true, referencedTable: "questions_prestations" })
      .maybeSingle(),
    promotionsEnCours(supabase),
  ]);

  if (error) throw error;
  return data ? toPrestation(data as unknown as Row, promotions) : undefined;
}

// Ordre de la praticienne : l'ordre des catégories, puis celui des soins dans
// chaque catégorie. Tous les lecteurs (site, tunnel, admin) le respectent.
export async function getCategories(): Promise<Categorie[]> {
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from("categories_prestations")
    .select("id, nom")
    .eq("actif", true)
    .order("ordre", { ascending: true });

  if (error) throw error;
  return data as Categorie[];
}
