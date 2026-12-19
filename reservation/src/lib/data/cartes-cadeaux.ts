import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { CarteCadeau, EtatCarte, OrigineCarte } from "@/lib/carte-cadeau/types";

// Lecture des Cartes cadeaux depuis la vue cartes_cadeaux_etat, qui calcule
// l'état (jamais stocké, voir ADR-0011). Par défaut avec la session de la
// praticienne (RLS) ; le webhook Stripe passe son client service_role.

// Une ligne de la vue, telle que PostgREST la renvoie (dates en texte).
export type LigneCarteCadeau = {
  id: string;
  numero: string;
  prestation_id: string;
  variante_id: string | null;
  soin_nom: string;
  duree_minutes: number;
  prix_centimes: number;
  prix_initial_centimes: number | null;
  promotion_id: string | null;
  promotions: { nom: string; code: string | null } | null;
  acheteur_nom: string;
  acheteur_email: string | null;
  acheteur_telephone: string | null;
  beneficiaire_nom: string;
  offert_par: string;
  valable_jusqu_au: string;
  origine: OrigineCarte;
  etat: EtatCarte;
  reservation_id: string | null;
  created_at: string;
  carte_envoyee_le: string | null;
};

const COLONNES =
  "id, numero, prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes, prix_initial_centimes, promotion_id, promotions(nom, code), acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par, valable_jusqu_au, origine, etat, reservation_id, created_at, carte_envoyee_le";

export function versCarteCadeau(ligne: LigneCarteCadeau): CarteCadeau {
  return {
    id: ligne.id,
    numero: ligne.numero,
    prestationId: ligne.prestation_id,
    varianteId: ligne.variante_id,
    soinNom: ligne.soin_nom,
    dureeMinutes: ligne.duree_minutes,
    prixCentimes: ligne.prix_centimes,
    prixInitialCentimes: ligne.prix_initial_centimes,
    promotionId: ligne.promotion_id,
    promotionNom: ligne.promotions?.nom ?? null,
    promotionCode: ligne.promotions?.code ?? null,
    acheteurNom: ligne.acheteur_nom,
    acheteurEmail: ligne.acheteur_email,
    acheteurTelephone: ligne.acheteur_telephone,
    beneficiaireNom: ligne.beneficiaire_nom,
    offertPar: ligne.offert_par,
    valableJusquAu: ligne.valable_jusqu_au,
    origine: ligne.origine,
    etat: ligne.etat,
    reservationId: ligne.reservation_id,
    createdAt: ligne.created_at,
    envoyeeLe: ligne.carte_envoyee_le,
  };
}

// Plus récentes d'abord ; le tri par état (valides d'abord) est l'affaire de
// l'écran admin.
export async function getCartesCadeaux(supabase?: SupabaseClient): Promise<CarteCadeau[]> {
  const client = supabase ?? (await createClient());
  const { data, error } = await client
    .from("cartes_cadeaux_etat")
    .select(COLONNES)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data as unknown as LigneCarteCadeau[]).map(versCarteCadeau);
}

export async function getCarteCadeau(
  id: string,
  supabase?: SupabaseClient,
): Promise<CarteCadeau | undefined> {
  const client = supabase ?? (await createClient());
  const { data, error } = await client
    .from("cartes_cadeaux_etat")
    .select(COLONNES)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  return data ? versCarteCadeau(data as unknown as LigneCarteCadeau) : undefined;
}
