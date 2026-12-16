import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { TypeEmail } from "@/lib/emails-non-delivres/regles";

// Emails non délivrés en cours (ADR-0015), avec la session de la praticienne
// (RLS). Chaque écran admin garde ceux qui comptent encore, avec les règles
// de regles.ts appliquées à ce qu'il a déjà chargé (Réservations, Cartes).

export type EmailNonDelivre = {
  id: string;
  type: TypeEmail;
  reservationId: string | null;
  carteId: string | null;
  commandeId: string | null;
  adresse: string;
  sujet: string;
  raison: string | null;
  temporaire: boolean;
  survenuLe: string;
};

type Ligne = {
  id: string;
  type: TypeEmail;
  reservation_id: string | null;
  carte_id: string | null;
  commande_id: string | null;
  adresse: string;
  sujet: string;
  raison: string | null;
  temporaire: boolean;
  survenu_le: string;
};

export async function getEmailsNonDelivres(supabase?: SupabaseClient): Promise<EmailNonDelivre[]> {
  const client = supabase ?? (await createClient());
  const { data, error } = await client
    .from("emails_non_delivres")
    .select("id, type, reservation_id, carte_id, commande_id, adresse, sujet, raison, temporaire, survenu_le")
    .order("survenu_le", { ascending: false });
  if (error) throw error;
  return (data as Ligne[]).map((l) => ({
    id: l.id,
    type: l.type,
    reservationId: l.reservation_id,
    carteId: l.carte_id,
    commandeId: l.commande_id,
    adresse: l.adresse,
    sujet: l.sujet,
    raison: l.raison,
    temporaire: l.temporaire,
    survenuLe: l.survenu_le,
  }));
}
