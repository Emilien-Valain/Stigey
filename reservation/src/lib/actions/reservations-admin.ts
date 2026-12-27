"use server";

import { lireCodeAdmin, messageRefusCode, refusDeLErreur } from "@/lib/promotion/code";
import { prixFigeLabel } from "@/lib/promotion/libelle";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { calculerCreneaux } from "@/lib/creneaux";
import { toISODate } from "@/lib/calendrier";
import {
  envoyerAnnulation,
  envoyerConfirmation,
  envoyerReport,
} from "@/lib/notify/reservation-emails";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { heuresLibres } from "@/lib/creneaux-admin";
import {
  CONTACT_MANQUANT,
  aujourdhuiAParis,
  dateIsoValide,
  heureValide,
  texte,
  validerContact,
} from "@/lib/saisie-admin";
import { uuidValide } from "@/lib/validation";
import { NON_CONNECTEE } from "./resultat";
import { estDeadlock } from "@/lib/db-erreurs";
import { dureeReservable } from "@/lib/data/durees";
import { libelleSoin, minutesEntre } from "@/lib/format";
import {
  QUESTIONNAIRE_A_RECHARGER,
  estErreurQuestionnaire,
  validerReponses,
  type ReponseFigee,
} from "@/lib/questionnaire";

function ajouterMinutes(heure: string, minutes: number): string {
  const [h, m] = heure.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

type ResaPourDuree = {
  prestation_id: string;
  variante_id: string | null;
  heure_debut: string;
  heure_fin: string;
  carte_cadeau_id: string | null;
};

// Durée à garder lors d'un Report. Réservation réglée par Carte cadeau : la
// durée est figée par la carte (ADR-0011), on garde celle déjà réservée.
// Sinon : durée actuelle de la Variante réservée (ou de la Prestation simple) ;
// si elle n'existe plus (Variante désactivée), on garde la durée déjà réservée.
// ADR-0011 : une Réservation réglée par Carte cadeau a lieu au plus tard à la
// fin de validité de la carte. Pour aller au-delà, la praticienne prolonge
// d'abord la carte.
async function finValiditeCarte(
  supabase: Awaited<ReturnType<typeof createClient>>,
  carteId: string | null,
): Promise<string | null> {
  if (!carteId) return null;
  const { data } = await supabase
    .from("cartes_cadeaux")
    .select("valable_jusqu_au")
    .eq("id", carteId)
    .single();
  return data?.valable_jusqu_au ?? null;
}

async function dureeDuReport(
  supabase: Awaited<ReturnType<typeof createClient>>,
  resa: ResaPourDuree,
): Promise<number> {
  const dejaReservee = minutesEntre(resa.heure_debut, resa.heure_fin);
  if (resa.carte_cadeau_id) return dejaReservee;
  return (await dureeReservable(supabase, resa.prestation_id, resa.variante_id)) ?? dejaReservee;
}

function revalider() {
  revalidatePath("/admin/aujourdhui");
  revalidatePath("/admin/reservations");
}

async function updateStatut(id: string, statut: "honoree" | "no_show" | "annulee") {
  const supabase = await createClient();
  const { error } = await supabase.from("reservations").update({ statut }).eq("id", id);
  if (error) throw error;
  revalider();
}

export async function marquerHonoree(id: string) {
  await updateStatut(id, "honoree");
}

export async function marquerNoShow(id: string) {
  await updateStatut(id, "no_show");
}

export async function annulerReservation(id: string) {
  const supabase = await createClient();

  const { data: avant, error: fetchError } = await supabase
    .from("reservations")
    .select("ics_sequence")
    .eq("id", id)
    .single();
  if (fetchError) throw fetchError;

  const { data, error } = await supabase
    .from("reservations")
    .update({ statut: "annulee", ics_sequence: avant.ics_sequence + 1 })
    .eq("id", id)
    .neq("statut", "annulee")
    .select("id, jour, heure_debut, heure_fin, nom, email, ics_sequence, variante_nom, prestations(nom)")
    .maybeSingle();
  if (error) throw error;

  revalider();
  // Déjà annulée (double clic, autre onglet) : la cliente a déjà été prévenue.
  if (!data) return;

  await envoyerAnnulation({
    id: data.id,
    jour: data.jour,
    heureDebut: data.heure_debut,
    heureFin: data.heure_fin,
    nom: data.nom,
    email: data.email,
    icsSequence: data.ics_sequence,
    prestationNom: libelleSoin(
      (data.prestations as unknown as { nom: string } | null)?.nom ?? "",
      data.variante_nom,
    ),
  });
}

export type ReportResult =
  | { ok: true }
  | { ok: false; conflit: true }
  | { ok: false; conflit: false; erreur: string };

// ADR-0001 : le Report percute la même contrainte d'exclusion que la
// réservation publique — pas de chemin séparé qui pourrait la contourner.
export async function reporterReservation(
  id: string,
  jour: string,
  heureDebut: string,
): Promise<ReportResult> {
  const supabase = await createClient();
  const { data: existante, error: fetchError } = await supabase
    .from("reservations")
    .select("prestation_id, variante_id, jour, heure_debut, heure_fin, ics_sequence, carte_cadeau_id")
    .eq("id", id)
    .single();

  if (fetchError) return { ok: false, conflit: false, erreur: fetchError.message };

  const ancienJour = existante.jour;
  const ancienneHeure = existante.heure_debut;

  const finValidite = await finValiditeCarte(supabase, existante.carte_cadeau_id);
  if (finValidite && jour > finValidite) {
    return {
      ok: false,
      conflit: false,
      erreur: `La carte cadeau est valable jusqu'au ${finValidite} : prolongez-la d'abord pour reporter après cette date.`,
    };
  }
  const duree = await dureeDuReport(supabase, existante);
  const heureFin = ajouterMinutes(heureDebut, duree);

  const appliquerReport = () =>
    supabase
      .from("reservations")
      .update({
        jour,
        heure_debut: heureDebut,
        heure_fin: heureFin,
        ics_sequence: existante.ics_sequence + 1,
      })
      .eq("id", id)
      .select("id, jour, heure_debut, heure_fin, nom, email, ics_sequence, variante_nom, prestations(nom)")
      .single();

  let resultat = await appliquerReport();

  // Deadlock sous vraie concurrence : transitoire, pas un vrai conflit de
  // créneau -> on retente une fois avant de conclure quoi que ce soit.
  if (resultat.error && estDeadlock(resultat.error)) {
    resultat = await appliquerReport();
  }

  const { data, error } = resultat;

  if (error) {
    if (error.code === "23P01") return { ok: false, conflit: true };
    return { ok: false, conflit: false, erreur: error.message };
  }

  revalider();

  await envoyerReport(
    {
      id: data.id,
      jour: data.jour,
      heureDebut: data.heure_debut,
      heureFin: data.heure_fin,
      nom: data.nom,
      email: data.email,
      icsSequence: data.ics_sequence,
      prestationNom: libelleSoin(
        (data.prestations as unknown as { nom: string } | null)?.nom ?? "",
        data.variante_nom,
      ),
    },
    ancienJour,
    ancienneHeure,
  );

  return { ok: true };
}

export type CreneauReport = { jour: string; heure: string };

// Créneaux libres pour reporter une Réservation : mêmes règles que la prise
// publique (ADR-0006), en excluant la Réservation qu'on déplace elle-même de
// la liste des occupations (sinon elle se bloquerait son propre créneau).
export async function listerCreneauxPourReport(
  reservationId: string,
  joursACouvrir = 14,
  maxResultats = 6,
): Promise<CreneauReport[]> {
  const supabase = await createClient();

  const { data: resa } = await supabase
    .from("reservations")
    .select("prestation_id, variante_id, heure_debut, heure_fin, carte_cadeau_id")
    .eq("id", reservationId)
    .single();
  if (!resa) return [];

  const [dureeMinutes, { data: reglages }, { data: dispos }] = await Promise.all([
    dureeDuReport(supabase, resa),
    supabase.from("reglages").select("battement_minutes").eq("id", 1).single(),
    supabase.from("disponibilites_recurrentes").select("jour_semaine, ouvert, heure_debut, heure_fin"),
  ]);
  if (!reglages || !dispos) return [];

  const debut = new Date();
  debut.setDate(debut.getDate() + 1);
  const fin = new Date(debut);
  fin.setDate(fin.getDate() + joursACouvrir);
  const finValidite = await finValiditeCarte(supabase, resa.carte_cadeau_id);
  if (finValidite && toISODate(fin) > finValidite) {
    const [a, m, j] = finValidite.split("-").map(Number);
    fin.setFullYear(a, m - 1, j);
  }

  const [{ data: indispos }, { data: reservations }] = await Promise.all([
    supabase
      .from("indisponibilites")
      .select("date_debut, date_fin, heure_debut, heure_fin")
      .lte("date_debut", toISODate(fin))
      .gte("date_fin", toISODate(debut)),
    supabase
      .from("reservations")
      .select("jour, heure_debut, heure_fin")
      .gte("jour", toISODate(debut))
      .lte("jour", toISODate(fin))
      .neq("statut", "annulee")
      .neq("id", reservationId),
  ]);

  const dispoParJour = new Map(dispos.map((d) => [d.jour_semaine, d]));
  const resultats: CreneauReport[] = [];

  for (let d = new Date(debut); d <= fin && resultats.length < maxResultats; d.setDate(d.getDate() + 1)) {
    const jourIso = toISODate(d);
    const dispo = dispoParJour.get(d.getDay());
    if (!dispo) continue;

    const slots = calculerCreneaux({
      dureeMinutes,
      battementMinutes: reglages.battement_minutes,
      dispoJour: { ouvert: dispo.ouvert, heureDebut: dispo.heure_debut, heureFin: dispo.heure_fin },
      indisponibilites: (indispos ?? [])
        .filter((i) => jourIso >= i.date_debut && jourIso <= i.date_fin)
        .map((i) => ({ heureDebut: i.heure_debut, heureFin: i.heure_fin })),
      reservationsExistantes: (reservations ?? [])
        .filter((r) => r.jour === jourIso)
        .map((r) => ({ heureDebut: r.heure_debut, heureFin: r.heure_fin })),
    });

    for (const s of slots) {
      if (s.libre && resultats.length < maxResultats) resultats.push({ jour: jourIso, heure: s.heure });
    }
  }

  return resultats;
}

// ============================================== Nouvelle réservation (ADR-0012)
// La praticienne saisit une Réservation pour un client au téléphone ou au
// salon : Prestation active du catalogue, Créneau calculé (ADR-0006), email
// facultatif. Chaque action revérifie la session et valide ses entrées (les
// paramètres sont `unknown` : une Server Action est joignable en POST direct).

const SOIN_INTROUVABLE = "Ce soin n'est plus proposé : rechargez la page.";
const VARIANTE_A_CHOISIR = "Choisissez une variante pour ce soin.";
const JOUR_PASSE = "Ce jour est déjà passé.";
const MESSAGE_GENERIQUE = "Une erreur est survenue. Réessayez dans un instant.";

export type ResultatCreneaux = { error?: string; heures?: string[] };

export async function listerCreneauxPourNouvelleReservation(
  prestationId: unknown,
  varianteId: unknown,
  jour: unknown,
): Promise<ResultatCreneaux> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(prestationId)) return { error: SOIN_INTROUVABLE };
  if (varianteId !== null && varianteId !== undefined && !uuidValide(varianteId)) {
    return { error: VARIANTE_A_CHOISIR };
  }
  if (!dateIsoValide(jour)) return { error: "Date invalide." };
  if (jour < aujourdhuiAParis()) return { error: JOUR_PASSE };

  // Lecture RLS de la praticienne : elle voit aussi les soins inactifs, que
  // la création refusera ; l'UI ne les propose pas.
  const duree = await dureeReservable(supabase, prestationId, varianteId ?? null);
  if (duree === null) return { error: varianteId ? SOIN_INTROUVABLE : VARIANTE_A_CHOISIR };

  return { heures: await heuresLibres(supabase, jour, duree) };
}

// conflit : le Créneau vient d'être pris (23P01, ADR-0001) ; l'UI recharge
// les Créneaux en gardant la saisie.
export type ResultatNouvelleReservation = { error?: string; conflit?: boolean };

function messageCreation(message: string): string {
  if (message.includes("prestation_introuvable")) return SOIN_INTROUVABLE;
  if (message.includes("variante_invalide")) return VARIANTE_A_CHOISIR;
  if (message.includes("jour_passe")) return JOUR_PASSE;
  if (message.includes("contact_manquant")) return CONTACT_MANQUANT;
  if (message.includes("coordonnees_incompletes")) return "Le nom du client est nécessaire.";
  if (estErreurQuestionnaire(message)) return QUESTIONNAIRE_A_RECHARGER;
  return MESSAGE_GENERIQUE;
}

type ReservationCreee = {
  id: string;
  jour: string;
  heure_debut: string;
  heure_fin: string;
  nom: string;
  email: string | null;
  telephone: string | null;
  ics_sequence: number;
  variante_nom: string | null;
  prix_centimes: number;
  prix_initial_centimes: number | null;
  promotion_id: string | null;
};

export async function creerReservationAdmin(
  input: unknown,
): Promise<ResultatNouvelleReservation> {
  const supabase = await createClient();
  // getUser() valide la session et donne la praticienne à qui rattacher la
  // Réservation (ADR-0001).
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return NON_CONNECTEE;
  if (typeof input !== "object" || input === null) return { error: "Formulaire invalide." };
  const brut = input as Record<string, unknown>;

  if (!uuidValide(brut.prestationId)) return { error: SOIN_INTROUVABLE };
  const varianteId = brut.varianteId ?? null;
  if (varianteId !== null && !uuidValide(varianteId)) return { error: VARIANTE_A_CHOISIR };
  if (!dateIsoValide(brut.jour)) return { error: "Date invalide." };
  if (brut.jour < aujourdhuiAParis()) return { error: JOUR_PASSE };
  if (!heureValide(brut.heure)) return { error: "Choisissez un créneau." };
  const nom = texte(brut.nom);
  if (!nom) return { error: "Le nom du client est nécessaire." };
  const contact = validerContact(brut.email, brut.telephone);
  if ("error" in contact) return contact;
  // Questionnaire (ADR-0014) : facultatif pour la praticienne.
  const reponses = validerReponses(brut.reponses);
  if (!reponses.ok) return { error: QUESTIONNAIRE_A_RECHARGER };

  // Code promo (ADR-0016) ; forcerCode = « Appliquer quand même ».
  const { code, forcer } = lireCodeAdmin(brut);

  const creer = () =>
    supabase
      .rpc("creer_reservation_admin", {
        p_prestation_id: brut.prestationId,
        p_variante_id: varianteId,
        p_praticienne_id: auth.user.id,
        p_jour: brut.jour,
        p_heure_debut: brut.heure,
        p_nom: nom,
        p_email: contact.email,
        p_telephone: contact.telephone,
        p_reponses: reponses.valeur,
        p_code: code,
        p_forcer: forcer,
      })
      .single<ReservationCreee>();

  let resultat = await creer();
  // Deadlock sous vraie concurrence : transitoire, on retente une fois.
  if (resultat.error && estDeadlock(resultat.error)) resultat = await creer();

  const { data, error } = resultat;
  if (error) {
    if (error.code === "23P01") return { conflit: true };
    if (error.code === "23514") return { error: "Adresse email invalide." };
    const refus = refusDeLErreur(error);
    if (refus !== null) return { error: messageRefusCode(refus) };
    return { error: messageCreation(error.message ?? "") };
  }

  revalider();

  const { data: prestation } = await supabase
    .from("prestations")
    .select("nom")
    .eq("id", brut.prestationId)
    .single();

  // Prix avec le Code promo (ADR-0016), s'il a gagné.
  let prixAvecCode: string | null = null;
  if (code && data.promotion_id && data.prix_initial_centimes !== null) {
    const { data: promo } = await supabase
      .from("promotions")
      .select("code")
      .eq("id", data.promotion_id)
      .maybeSingle();
    if (promo?.code) {
      prixAvecCode = prixFigeLabel(data.prix_centimes, data.prix_initial_centimes, null, promo.code);
    }
  }

  // Pas de notification à la praticienne : c'est elle qui crée (ADR-0012).
  // Sans email, envoyerConfirmation ne fait rien. Best-effort mais attendu :
  // un runtime serverless peut couper une promesse laissée en arrière-plan.
  await envoyerConfirmation({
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
  });

  return {};
}

export type ReponsesPrecedentes = {
  id: string;
  jour: string; // "YYYY-MM-DD"
  prestation: string;
  reponses: ReponseFigee[];
};

// Réponses au Questionnaire des autres Réservations du même email (ADR-0014),
// les plus récentes d'abord. Admin seulement : sur le site, n'importe qui
// pourrait taper l'email d'une autre personne. Sans email : aucune.
export async function listerReponsesPrecedentes(
  reservationId: unknown,
): Promise<{ error?: string; reservations?: ReponsesPrecedentes[] }> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(reservationId)) return { error: "Réservation introuvable." };

  const { data: resa } = await supabase
    .from("reservations")
    .select("email")
    .eq("id", reservationId)
    .maybeSingle();
  if (!resa?.email) return { reservations: [] };

  // ilike sans joker : même adresse, casse ignorée.
  const email = resa.email.replace(/[\\%_]/g, (c: string) => `\\${c}`);
  const { data, error } = await supabase
    .from("reservations")
    .select("id, jour, variante_nom, reponses, prestations(nom)")
    .ilike("email", email)
    .neq("id", reservationId)
    .neq("reponses", "[]")
    .order("jour", { ascending: false })
    .limit(10);
  if (error) return { error: MESSAGE_GENERIQUE };

  type Ligne = {
    id: string;
    jour: string;
    variante_nom: string | null;
    reponses: ReponseFigee[];
    prestations: { nom: string } | null;
  };
  return {
    reservations: (data as unknown as Ligne[]).map((r) => ({
      id: r.id,
      jour: r.jour,
      prestation: libelleSoin(r.prestations?.nom ?? "", r.variante_nom),
      reponses: r.reponses,
    })),
  };
}
