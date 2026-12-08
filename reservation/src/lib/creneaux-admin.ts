import type { SupabaseClient } from "@supabase/supabase-js";
import { calculerCreneaux } from "@/lib/creneaux";

function jourSemaineDe(jour: string): number {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j)).getUTCDay();
}

// Heures libres d'un jour pour une durée donnée, vues par la praticienne :
// même calcul que la prise de rendez-vous publique (ADR-0006). Sert à la
// Réservation depuis une Carte cadeau et à la Nouvelle réservation de l'admin.
// L'affichage reste optimiste : la création tranche (ADR-0001).
export async function heuresLibres(
  supabase: SupabaseClient,
  jour: string,
  dureeMinutes: number,
): Promise<string[]> {
  const [{ data: reglages }, { data: dispo }, { data: indispos }, { data: reservations }] =
    await Promise.all([
      supabase.from("reglages").select("battement_minutes").eq("id", 1).single(),
      supabase
        .from("disponibilites_recurrentes")
        .select("ouvert, heure_debut, heure_fin")
        .eq("jour_semaine", jourSemaineDe(jour))
        .maybeSingle(),
      supabase
        .from("indisponibilites")
        .select("heure_debut, heure_fin")
        .lte("date_debut", jour)
        .gte("date_fin", jour),
      supabase
        .from("reservations")
        .select("heure_debut, heure_fin")
        .eq("jour", jour)
        .neq("statut", "annulee"),
    ]);
  if (!reglages || !dispo) return [];

  const slots = calculerCreneaux({
    dureeMinutes,
    battementMinutes: reglages.battement_minutes,
    dispoJour: { ouvert: dispo.ouvert, heureDebut: dispo.heure_debut, heureFin: dispo.heure_fin },
    indisponibilites: (indispos ?? []).map((i) => ({
      heureDebut: i.heure_debut,
      heureFin: i.heure_fin,
    })),
    reservationsExistantes: (reservations ?? []).map((r) => ({
      heureDebut: r.heure_debut,
      heureFin: r.heure_fin,
    })),
  });
  return slots.filter((s) => s.libre).map((s) => s.heure);
}
