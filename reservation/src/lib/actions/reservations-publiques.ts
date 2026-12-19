"use server";

import { createPublicClient } from "@/lib/supabase/public";
import { calculerCreneaux, type Slot } from "@/lib/creneaux";
import { emailValide } from "@/lib/validation";
import {
  envoyerConfirmation,
  envoyerNotificationPraticienne,
  icsConfirmation,
} from "@/lib/notify/reservation-emails";
import { estDeadlock } from "@/lib/db-erreurs";
import { dureeReservable } from "@/lib/data/durees";
import { libelleSoin } from "@/lib/format";
import { finOuverture, toISODate } from "@/lib/calendrier";
import {
  QUESTIONNAIRE_A_RECHARGER,
  estErreurQuestionnaire,
  validerReponses,
  type Reponses,
} from "@/lib/questionnaire";
import { messageRefusCode, refusDeLErreur } from "@/lib/promotion/code";
import { prixFigeLabel } from "@/lib/promotion/libelle";

function jourSemaineDe(jour: string): number {
  const [y, m, d] = jour.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

export async function getCreneauxDisponibles(
  prestationId: string,
  jour: string,
  varianteId?: string,
): Promise<Slot[]> {
  const supabase = createPublicClient();

  const [dureeMinutes, { data: reglages }, { data: dispo }, { data: indispos }, { data: reservations }] =
    await Promise.all([
      dureeReservable(supabase, prestationId, varianteId),
      supabase.from("reglages").select("battement_minutes").eq("id", 1).single(),
      supabase
        .from("disponibilites_recurrentes")
        .select("ouvert, heure_debut, heure_fin")
        .eq("jour_semaine", jourSemaineDe(jour))
        .single(),
      supabase
        .from("indisponibilites")
        .select("heure_debut, heure_fin")
        .lte("date_debut", jour)
        .gte("date_fin", jour),
      // RLS interdit à anon de lire reservations directement (vie privée) :
      // cette RPC (SECURITY DEFINER) n'expose que les plages horaires.
      supabase.rpc("creneaux_occupes_le", { p_jour: jour }),
    ]);

  if (dureeMinutes === null || !dispo || !reglages) return [];

  return calculerCreneaux({
    dureeMinutes,
    battementMinutes: reglages.battement_minutes,
    dispoJour: {
      ouvert: dispo.ouvert,
      heureDebut: dispo.heure_debut,
      heureFin: dispo.heure_fin,
    },
    indisponibilites: (indispos ?? []).map((i) => ({
      heureDebut: i.heure_debut,
      heureFin: i.heure_fin,
    })),
    reservationsExistantes: (
      (reservations ?? []) as { heure_debut: string; heure_fin: string }[]
    ).map((r) => ({
      heureDebut: r.heure_debut,
      heureFin: r.heure_fin,
    })),
  });
}

export async function getJoursOuverts(): Promise<number[]> {
  const supabase = createPublicClient();
  const { data } = await supabase
    .from("disponibilites_recurrentes")
    .select("jour_semaine")
    .eq("ouvert", true);
  return (data ?? []).map((d) => d.jour_semaine);
}

// Ouverture du calendrier (réglage de la praticienne, en mois) et jours
// bloqués sur la journée entière d'ici là, pour griser la grille.
export async function getOuvertureCalendrier(): Promise<{
  ouvertureMois: number;
  joursBloques: string[];
}> {
  const supabase = createPublicClient();
  const aujourdhui = toISODate(new Date());
  const [{ data: reglages }, { data: indispos }] = await Promise.all([
    supabase.from("reglages").select("ouverture_mois").eq("id", 1).single(),
    supabase
      .from("indisponibilites")
      .select("date_debut, date_fin")
      .is("heure_debut", null)
      .gte("date_fin", aujourdhui),
  ]);
  const ouvertureMois = reglages?.ouverture_mois ?? 3;
  const fin = toISODate(finOuverture(ouvertureMois));
  const joursBloques: string[] = [];
  for (const i of indispos ?? []) {
    const [y, m, d] = (i.date_debut as string).split("-").map(Number);
    for (let j = new Date(y, m - 1, d); toISODate(j) <= i.date_fin && toISODate(j) <= fin; j.setDate(j.getDate() + 1)) {
      joursBloques.push(toISODate(j));
    }
  }
  return { ouvertureMois, joursBloques };
}

export type ReservationInput = {
  prestationId: string;
  // Obligatoire si la Prestation a des Variantes (contrôlé en base).
  varianteId?: string;
  jour: string;
  heure: string;
  nom: string;
  email: string;
  telephone: string;
  // Questionnaire de la Prestation (ADR-0014), par id de question.
  reponses?: Reponses;
  // Code promo saisi (ADR-0016), revérifié en base.
  code?: string;
};

export type ReservationResult =
  // ics : l'invitation de la confirmation, pour « Ajouter à mon agenda ».
  | { ok: true; jour: string; heure: string; ics: string }
  | { ok: false; conflit: true }
  | { ok: false; conflit: false; erreur: string; codeRefuse?: true };

// UUID de l'unique praticienne. Par défaut le seed local (voir
// supabase/seed.sql) ; en production ce n'est pas le même utilisateur Auth,
// donc PRATICIENNE_ID doit être défini côté Vercel avec le vrai UUID.
// Reste correct pour ADR-0001 : chaque Réservation est rattachée à une
// praticienne, prêt pour un futur multi-praticienne.
const PRATICIENNE_ID = process.env.PRATICIENNE_ID ?? "11111111-1111-4111-8111-111111111111";

export async function creerReservation(input: ReservationInput): Promise<ReservationResult> {
  if (!emailValide(input.email)) {
    return { ok: false, conflit: false, erreur: "Email invalide." };
  }
  const reponses = validerReponses(input.reponses);
  if (!reponses.ok) return { ok: false, conflit: false, erreur: QUESTIONNAIRE_A_RECHARGER };

  const supabase = createPublicClient();
  const rpcArgs = {
    p_prestation_id: input.prestationId,
    p_praticienne_id: PRATICIENNE_ID,
    p_jour: input.jour,
    p_heure_debut: input.heure,
    p_nom: input.nom,
    p_email: input.email,
    p_telephone: input.telephone || null,
    p_variante_id: input.varianteId ?? null,
    p_reponses: reponses.valeur,
    p_code: typeof input.code === "string" && input.code.trim() ? input.code.trim() : null,
  };
  let resultat = await supabase.rpc("creer_reservation", rpcArgs);

  // Deadlock sous vraie concurrence : transitoire, pas un vrai conflit de
  // créneau -> on retente une fois avant de conclure quoi que ce soit.
  if (resultat.error && estDeadlock(resultat.error)) {
    resultat = await supabase.rpc("creer_reservation", rpcArgs);
  }

  const { data, error } = resultat;

  if (error) {
    // ADR-0001 : conflit de créneau au lancement -> message explicite,
    // jamais une erreur opaque.
    if (error.code === "23P01") {
      return { ok: false, conflit: true };
    }
    if (estErreurQuestionnaire(error.message ?? "")) {
      return { ok: false, conflit: false, erreur: QUESTIONNAIRE_A_RECHARGER };
    }
    const refus = refusDeLErreur(error);
    if (refus !== null) {
      return { ok: false, conflit: false, erreur: messageRefusCode(refus), codeRefuse: true };
    }
    if (error.message?.includes("hors_calendrier")) {
      return {
        ok: false,
        conflit: false,
        erreur: "Ce jour n'est pas encore ouvert à la réservation. Choisissez une date plus proche.",
      };
    }
    console.error("creer_reservation RPC error:", JSON.stringify(error));
    return { ok: false, conflit: false, erreur: error.message };
  }

  const { data: prestation } = await supabase
    .from("prestations")
    .select("nom")
    .eq("id", data.prestation_id)
    .single();

  // Best-effort (les fonctions d'envoi avalent leurs propres erreurs) : on
  // attend l'envoi avant de répondre, sinon un runtime serverless peut
  // couper la fonction avant qu'une promesse "en arrière-plan" n'ait fini
  // d'envoyer.
  // Le code a-t-il gagné (ADR-0016) ? anon ne voit que les Promotions
  // automatiques : une promotion figée qu'il ne voit pas est celle du code.
  let prixAvecCode: string | null = null;
  if (rpcArgs.p_code && data.promotion_id && data.prix_initial_centimes !== null) {
    const { data: auto } = await supabase
      .from("promotions")
      .select("id")
      .eq("id", data.promotion_id)
      .maybeSingle();
    if (!auto) {
      prixAvecCode = prixFigeLabel(data.prix_centimes, data.prix_initial_centimes, null, rpcArgs.p_code.toUpperCase());
    }
  }

  const emailReservation = {
    id: data.id,
    jour: data.jour,
    heureDebut: data.heure_debut,
    heureFin: data.heure_fin,
    nom: data.nom,
    email: data.email,
    telephone: data.telephone,
    icsSequence: data.ics_sequence,
    prestationNom: libelleSoin(prestation?.nom ?? "", data.variante_nom),
    prixAvecCode,
  };
  await Promise.all([
    envoyerConfirmation(emailReservation),
    envoyerNotificationPraticienne(emailReservation),
  ]);

  return { ok: true, jour: data.jour, heure: data.heure_debut, ics: icsConfirmation(emailReservation) };
}
