import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { urlSite } from "@/lib/url-site";

// Commandes de Carte cadeau en attente de paiement (ADR-0015), lues depuis la
// vue commandes_cartes_etat (état calculé). Admin : session de la praticienne
// (RLS). Page publique de paiement : client service_role, le jeton du lien
// servant de justificatif.

export type EtatCommande = "en_attente" | "expiree" | "payee" | "annulee";

export type CommandeCarte = {
  id: string;
  jeton: string;
  prestationId: string;
  soinNom: string;
  dureeMinutes: number;
  prixCentimes: number;
  prixInitialCentimes: number | null;
  acheteurNom: string;
  acheteurEmail: string;
  acheteurTelephone: string | null;
  beneficiaireNom: string;
  offertPar: string;
  expireLe: string;
  etat: EtatCommande;
  carteId: string | null;
  stripeSessionId: string | null;
  lienEnvoyeLe: string | null;
  createdAt: string;
};

type Ligne = {
  id: string;
  jeton: string;
  prestation_id: string;
  soin_nom: string;
  duree_minutes: number;
  prix_centimes: number;
  prix_initial_centimes: number | null;
  acheteur_nom: string;
  acheteur_email: string;
  acheteur_telephone: string | null;
  beneficiaire_nom: string;
  offert_par: string;
  expire_le: string;
  etat: EtatCommande;
  carte_id: string | null;
  stripe_checkout_session_id: string | null;
  lien_envoye_le: string | null;
  created_at: string;
};

const COLONNES =
  "id, jeton, prestation_id, soin_nom, duree_minutes, prix_centimes, prix_initial_centimes, acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par, expire_le, etat, carte_id, stripe_checkout_session_id, lien_envoye_le, created_at";

function versCommande(l: Ligne): CommandeCarte {
  return {
    id: l.id,
    jeton: l.jeton,
    prestationId: l.prestation_id,
    soinNom: l.soin_nom,
    dureeMinutes: l.duree_minutes,
    prixCentimes: l.prix_centimes,
    prixInitialCentimes: l.prix_initial_centimes,
    acheteurNom: l.acheteur_nom,
    acheteurEmail: l.acheteur_email,
    acheteurTelephone: l.acheteur_telephone,
    beneficiaireNom: l.beneficiaire_nom,
    offertPar: l.offert_par,
    expireLe: l.expire_le,
    etat: l.etat,
    carteId: l.carte_id,
    stripeSessionId: l.stripe_checkout_session_id,
    lienEnvoyeLe: l.lien_envoye_le,
    createdAt: l.created_at,
  };
}

export function urlLienPaiement(jeton: string): string {
  return `${urlSite()}/carte-cadeau/payer/${jeton}`;
}

// Plus récentes d'abord.
export async function getCommandesCartes(supabase?: SupabaseClient): Promise<CommandeCarte[]> {
  const client = supabase ?? (await createClient());
  const { data, error } = await client
    .from("commandes_cartes_etat")
    .select(COLONNES)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data as Ligne[]).map(versCommande);
}

export async function getCommandeCarte(
  id: string,
  supabase?: SupabaseClient,
): Promise<CommandeCarte | undefined> {
  const client = supabase ?? (await createClient());
  const { data, error } = await client.from("commandes_cartes_etat").select(COLONNES).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? versCommande(data as Ligne) : undefined;
}

// Page publique : seulement avec le jeton exact du lien.
export async function getCommandeParJeton(jeton: string): Promise<CommandeCarte | undefined> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(jeton)) return undefined;
  const { data, error } = await createServiceClient()
    .from("commandes_cartes_etat")
    .select(COLONNES)
    .eq("jeton", jeton)
    .maybeSingle();
  if (error) throw error;
  return data ? versCommande(data as Ligne) : undefined;
}
