import { createClient } from "@/lib/supabase/server";
import { dureeLabel, libelleSoin, minutesEntre } from "@/lib/format";
import type { ReponseFigee } from "@/lib/questionnaire";

export type Statut = "confirmee" | "annulee" | "honoree" | "no_show";

// ADR-0012 : `site` (réservée en ligne) ou `salon` (saisie par la praticienne).
export type Origine = "site" | "salon";

export type ReservationAvecPrestation = {
  id: string;
  jour: string;
  heureDebut: string;
  heureFin: string;
  nom: string;
  // Null quand la praticienne l'a saisie sans email (ADR-0012).
  email: string | null;
  telephone: string | null;
  statut: Statut;
  origine: Origine;
  // « Coiffage – Chignon » quand une Variante a été choisie.
  prestationNom: string;
  // Nom de la Prestation seule, sans la Variante : sert au filtre de l'admin.
  prestationBase: string;
  dureeLabel: string;
  // Instantané pris à la réservation ; null pour les plus anciennes.
  prixCentimes: number | null;
  // Réservation réglée par une Carte cadeau (ADR-0011) : son numéro, sinon null.
  carteCadeauNumero: string | null;
  // Promotion appliquée à la réservation (ADR-0013) : prix avant réduction,
  // et la promotion. Null sans promotion.
  prixInitialCentimes: number | null;
  promotionId: string | null;
  promotionNom: string | null;
  promotionCode: string | null; // Code promo (ADR-0016)
  // Réponses au Questionnaire, figées à la réservation (ADR-0014).
  reponses: ReponseFigee[];
};

type Row = {
  id: string;
  jour: string;
  heure_debut: string;
  heure_fin: string;
  nom: string;
  email: string | null;
  telephone: string | null;
  statut: Statut;
  origine: Origine;
  variante_nom: string | null;
  prix_centimes: number | null;
  prix_initial_centimes: number | null;
  promotion_id: string | null;
  prestations: { nom: string } | null;
  cartes_cadeaux: { numero: string } | null;
  promotions: { nom: string; code: string | null } | null;
  reponses: ReponseFigee[];
};

const SELECT =
  "id, jour, heure_debut, heure_fin, nom, email, telephone, statut, origine, variante_nom, prix_centimes, prix_initial_centimes, promotion_id, reponses, prestations(nom), cartes_cadeaux(numero), promotions(nom, code)";

function toReservation(row: Row): ReservationAvecPrestation {
  return {
    id: row.id,
    jour: row.jour,
    heureDebut: row.heure_debut,
    heureFin: row.heure_fin,
    nom: row.nom,
    email: row.email,
    telephone: row.telephone,
    statut: row.statut,
    origine: row.origine,
    prestationNom: libelleSoin(row.prestations?.nom ?? "", row.variante_nom),
    prestationBase: row.prestations?.nom ?? "",
    // La durée réservée, pas celle du catalogue : elle ne bouge pas si la
    // praticienne modifie ensuite la Prestation ou la Variante.
    dureeLabel: dureeLabel(minutesEntre(row.heure_debut, row.heure_fin)),
    prixCentimes: row.prix_centimes,
    carteCadeauNumero: row.cartes_cadeaux?.numero ?? null,
    prixInitialCentimes: row.prix_initial_centimes,
    promotionId: row.promotion_id,
    promotionNom: row.promotions?.nom ?? null,
    promotionCode: row.promotions?.code ?? null,
    reponses: row.reponses,
  };
}

function aujourdhui(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getReservationsDuJour(): Promise<ReservationAvecPrestation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservations")
    .select(SELECT)
    .eq("jour", aujourdhui())
    .neq("statut", "annulee")
    .order("heure_debut", { ascending: true });

  if (error) throw error;
  return (data as unknown as Row[]).map(toReservation);
}

export async function getReservationsAvenir(): Promise<ReservationAvecPrestation[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservations")
    .select(SELECT)
    .gte("jour", aujourdhui())
    .order("jour", { ascending: true })
    .order("heure_debut", { ascending: true });

  if (error) throw error;
  return (data as unknown as Row[]).map(toReservation);
}

// `depuis` (AAAA-MM-JJ, inclus) borne la période ; sans lui, tout l'historique.
export async function getReservationsHistorique(
  depuis?: string,
): Promise<ReservationAvecPrestation[]> {
  const supabase = await createClient();
  let requete = supabase.from("reservations").select(SELECT).lt("jour", aujourdhui());
  if (depuis) requete = requete.gte("jour", depuis);
  const { data, error } = await requete
    .order("jour", { ascending: false })
    .order("heure_debut", { ascending: false });

  if (error) throw error;
  return (data as unknown as Row[]).map(toReservation);
}

export async function getReservation(
  id: string,
): Promise<ReservationAvecPrestation | undefined> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservations")
    .select(SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data ? toReservation(data as unknown as Row) : undefined;
}
