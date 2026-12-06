"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { getCarteCadeau } from "@/lib/data/cartes-cadeaux";
import { dateLongue, genererPdfCarte } from "@/lib/carte-cadeau/pdf";
import { envoyerCarteCadeau } from "@/lib/notify/carte-cadeau-emails";
import { envoyerConfirmation, envoyerNotificationPraticienne } from "@/lib/notify/reservation-emails";
import { calculerCreneaux } from "@/lib/creneaux";
import { estDeadlock } from "@/lib/db-erreurs";
import { emailValide, uuidValide } from "@/lib/validation";
import { NON_CONNECTEE, type ResultatAction } from "./resultat";
import type { CarteCadeau } from "@/lib/carte-cadeau/types";

// Gestion des Cartes cadeaux par la praticienne (ADR-0011) : rattrapage
// (renvoi de l'email), prolongation, remboursement, vente au salon. Chaque
// action est joignable en POST direct : elle revérifie la session et valide
// ses entrées elle-même (les paramètres sont `unknown` à dessein).

const CARTE_INTROUVABLE: ResultatAction = { error: "Cette carte est introuvable." };
const MESSAGE_GENERIQUE = "Une erreur est survenue. Réessayez dans un instant.";
const ERREUR_GENERIQUE: ResultatAction = { error: MESSAGE_GENERIQUE };
const CARTE_UTILISEE: ResultatAction = {
  error: "Cette carte a déjà servi pour une réservation : elle ne se rembourse pas.",
};

function revalider() {
  revalidatePath("/admin/cartes-cadeaux");
}

// "YYYY-MM-DD" et une vraie date du calendrier (pas de 31 février).
function dateIsoValide(valeur: unknown): valeur is string {
  if (typeof valeur !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valeur)) return false;
  const [a, m, j] = valeur.split("-").map(Number);
  const date = new Date(Date.UTC(a, m - 1, j));
  return date.getUTCFullYear() === a && date.getUTCMonth() === m - 1 && date.getUTCDate() === j;
}

// Date du jour à Paris, comme la vue cartes_cadeaux_etat.
function aujourdhuiAParis(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

function texte(valeur: unknown, max = 120): string | null {
  if (typeof valeur !== "string") return null;
  const propre = valeur.replace(/\s+/g, " ").trim();
  return propre.length > 0 && propre.length <= max ? propre : null;
}

// Prolonger : la nouvelle date de fin de validité est forcément plus tardive
// que l'actuelle (et pas dans le passé). Une carte remboursée ne se prolonge
// pas. Le PDF, généré à la demande, porte aussitôt la nouvelle date.
export async function prolongerCarte(id: unknown, nouvelleDate: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return CARTE_INTROUVABLE;
  if (!dateIsoValide(nouvelleDate)) return { error: "Date invalide." };

  const carte = await getCarteCadeau(id, supabase);
  if (!carte) return CARTE_INTROUVABLE;
  if (carte.etat === "remboursee") return { error: "Une carte remboursée ne se prolonge pas." };
  if (nouvelleDate <= carte.valableJusquAu || nouvelleDate < aujourdhuiAParis()) {
    return { error: "La nouvelle date doit être postérieure à la date de fin actuelle." };
  }

  // Condition répétée dans l'update : deux prolongations concurrentes ne
  // peuvent pas raccourcir la validité.
  const { data, error } = await supabase
    .from("cartes_cadeaux")
    .update({ valable_jusqu_au: nouvelleDate })
    .eq("id", id)
    .eq("remboursee", false)
    .lt("valable_jusqu_au", nouvelleDate)
    .select("id");
  if (error) return ERREUR_GENERIQUE;
  if (data.length === 0) {
    return { error: "La carte a changé entre-temps : rechargez la page puis réessayez." };
  }

  revalider();
  return {};
}

// Remboursée : seulement une carte Valide ou Expirée (une carte Utilisée a
// servi). Le remboursement lui-même se fait dans Stripe, avant.
export async function marquerCarteRemboursee(id: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return CARTE_INTROUVABLE;

  const carte = await getCarteCadeau(id, supabase);
  if (!carte) return CARTE_INTROUVABLE;
  if (carte.etat === "remboursee") return { error: "Cette carte est déjà remboursée." };
  if (carte.etat === "utilisee") return CARTE_UTILISEE;

  const { data, error } = await supabase
    .from("cartes_cadeaux")
    .update({ remboursee: true })
    .eq("id", id)
    .eq("remboursee", false)
    .select("id");
  if (error) {
    // Réservation créée entre la lecture ci-dessus et l'update : le trigger
    // de 0008 refuse le remboursement.
    if (error.message?.includes("carte_utilisee")) return CARTE_UTILISEE;
    return ERREUR_GENERIQUE;
  }
  if (data.length === 0) return { error: "Cette carte est déjà remboursée." };

  revalider();
  return {};
}

// Rattrapage : renvoie la carte (PDF joint) à l'acheteur, en corrigeant son
// adresse au passage si elle a changé. L'envoi est best-effort (voir
// carte-cadeau-emails.ts) : un échec Resend est loggé, pas remonté.
export async function renvoyerEmailCarte(id: unknown, email: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return CARTE_INTROUVABLE;
  if (typeof email !== "string" || email.length > 254 || !emailValide(email)) {
    return { error: "Adresse email invalide." };
  }
  const adresse = email.trim();

  const avant = await getCarteCadeau(id, supabase);
  if (!avant) return CARTE_INTROUVABLE;
  if (avant.etat === "remboursee") return { error: "Une carte remboursée ne se renvoie pas." };

  let carte = avant;
  if (adresse !== avant.acheteurEmail) {
    const { error } = await supabase
      .from("cartes_cadeaux")
      .update({ acheteur_email: adresse })
      .eq("id", id);
    if (error) return ERREUR_GENERIQUE;
    carte = { ...avant, acheteurEmail: adresse };
    revalider();
  }

  const envoi = await envoyerEtNoter(supabase, carte);
  if (envoi === "echec") {
    return { error: "L'email n'est pas parti. Réessayez dans un instant, ou téléchargez le PDF." };
  }
  if (envoi === "non_configure") {
    return { error: "L'envoi d'emails n'est pas configuré sur ce site : rien n'est parti. Téléchargez le PDF." };
  }
  return {};
}

// Envoie la carte et note la date d'envoi si Resend l'a acceptée : l'admin
// affiche ainsi si, et quand, la carte est partie.
async function envoyerEtNoter(
  supabase: Awaited<ReturnType<typeof createClient>>,
  carte: CarteCadeau,
): Promise<StatutEmail> {
  const envoi = await envoyerCarteCadeau(carte, await genererPdfCarte(carte));
  if (envoi === "envoye") {
    await supabase
      .from("cartes_cadeaux")
      .update({ carte_envoyee_le: new Date().toISOString() })
      .eq("id", carte.id);
  }
  return envoi;
}

export type StatutEmail = "envoye" | "non_configure" | "echec" | "sans_email";

export type ResultatVente = {
  error?: string;
  carteId?: string;
  numero?: string;
  email?: StatutEmail;
};

function messageVente(message: string): string {
  if (message.includes("prestation_non_offrable") || message.includes("prestation_introuvable")) {
    return "Ce soin n'est plus proposé en carte cadeau.";
  }
  if (message.includes("variante_invalide")) return "Choisissez une variante de ce soin.";
  if (message.includes("coordonnees_incompletes")) {
    return "Le nom de l'acheteur, le bénéficiaire et « offert par » sont nécessaires.";
  }
  return MESSAGE_GENERIQUE;
}

// Vente au salon (TPE, espèces) : même formulaire que l'achat en ligne, email
// de l'acheteur facultatif, prix = tarif actuel du soin (fixé en base par
// creer_carte_salon). Le PDF et l'email sont proposés ensuite dans l'UI.
export async function vendreCarteAuSalon(input: unknown): Promise<ResultatVente> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (typeof input !== "object" || input === null) return { error: "Formulaire invalide." };
  const brut = input as Record<string, unknown>;

  if (!uuidValide(brut.prestationId)) return { error: "Choisissez un soin." };
  const varianteId = brut.varianteId ?? null;
  if (varianteId !== null && !uuidValide(varianteId)) {
    return { error: "Choisissez une variante de ce soin." };
  }

  const acheteurNom = texte(brut.acheteurNom);
  const beneficiaireNom = texte(brut.beneficiaireNom);
  const offertPar = texte(brut.offertPar);
  if (!acheteurNom || !beneficiaireNom || !offertPar) {
    return { error: "Le nom de l'acheteur, le bénéficiaire et « offert par » sont nécessaires." };
  }

  const emailSaisi = typeof brut.acheteurEmail === "string" ? brut.acheteurEmail.trim() : "";
  if (emailSaisi && (emailSaisi.length > 254 || !emailValide(emailSaisi))) {
    return { error: "Adresse email invalide." };
  }
  const telephone =
    typeof brut.acheteurTelephone === "string" ? brut.acheteurTelephone.trim().slice(0, 30) : "";

  const { data, error } = await supabase
    .rpc("creer_carte_salon", {
      p_prestation_id: brut.prestationId,
      p_variante_id: varianteId,
      p_acheteur_nom: acheteurNom,
      p_acheteur_email: emailSaisi || null,
      p_acheteur_telephone: telephone || null,
      p_beneficiaire_nom: beneficiaireNom,
      p_offert_par: offertPar,
    })
    .single<{ id: string; numero: string }>();
  if (error) return { error: messageVente(error.message ?? "") };

  // Un email saisi au salon : la carte y part tout de suite. La vente reste
  // enregistrée même si l'envoi échoue (l'écran le dit, et propose de réessayer).
  let email: StatutEmail = "sans_email";
  if (emailSaisi) {
    const carte = await getCarteCadeau(data.id, supabase);
    if (carte) email = await envoyerEtNoter(supabase, carte);
    else email = "echec";
  }

  revalider();
  return { carteId: data.id, numero: data.numero, email };
}

// ================================================ Réservation depuis une carte
// La praticienne crée la Réservation depuis la carte (ADR-0011) : le soin est
// imposé par la carte, elle choisit un jour, un Créneau et saisit les
// coordonnées du bénéficiaire.

export type ResultatCreneauxCarte = { error?: string; heures?: string[] };

function jourSemaineDe(jour: string): number {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j)).getUTCDay();
}

function messageValidite(valableJusquAu: string): string {
  return `Le rendez-vous doit avoir lieu au plus tard le ${dateLongue(valableJusquAu)}, fin de validité de la carte.`;
}

// Créneaux libres d'un jour pour cette carte : même calcul que la prise de
// rendez-vous et le Report (ADR-0006), avec la durée figée sur la carte, et
// jusqu'à la fin de validité seulement. L'affichage reste optimiste : la
// création tranche (ADR-0001).
export async function listerCreneauxPourCarte(
  carteId: unknown,
  jour: unknown,
): Promise<ResultatCreneauxCarte> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(carteId)) return CARTE_INTROUVABLE;
  if (!dateIsoValide(jour)) return { error: "Date invalide." };

  const carte = await getCarteCadeau(carteId, supabase);
  if (!carte) return CARTE_INTROUVABLE;
  if (jour < aujourdhuiAParis()) return { error: "Ce jour est déjà passé." };
  if (jour > carte.valableJusquAu) return { error: messageValidite(carte.valableJusquAu) };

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
  if (!reglages || !dispo) return { heures: [] };

  const slots = calculerCreneaux({
    dureeMinutes: carte.dureeMinutes,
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
  return { heures: slots.filter((s) => s.libre).map((s) => s.heure) };
}

// conflit : le Créneau vient d'être pris (23P01, ADR-0001) ; l'UI recharge
// les Créneaux en gardant les coordonnées saisies.
export type ResultatReservationCarte = { error?: string; conflit?: boolean };

const CARTE_INUTILISABLE =
  "Cette carte n'est plus utilisable (déjà utilisée, remboursée ou expirée) : rechargez la page.";

function messageReservationCarte(message: string, valableJusquAu: string): string {
  if (message.includes("carte_expiree_a_cette_date")) return messageValidite(valableJusquAu);
  if (message.includes("carte_indisponible") || message.includes("carte_introuvable")) {
    return CARTE_INUTILISABLE;
  }
  if (message.includes("coordonnees_incompletes")) return "Le nom et l'email sont nécessaires.";
  return MESSAGE_GENERIQUE;
}

type ReservationCreee = {
  id: string;
  jour: string;
  heure_debut: string;
  heure_fin: string;
  nom: string;
  email: string;
  telephone: string | null;
  ics_sequence: number;
};

export async function creerReservationDepuisCarte(
  input: unknown,
): Promise<ResultatReservationCarte> {
  const supabase = await createClient();
  // getUser() valide la session (comme estPraticienneConnectee) et donne la
  // praticienne à qui rattacher la Réservation (ADR-0001).
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return NON_CONNECTEE;
  if (typeof input !== "object" || input === null) return { error: "Formulaire invalide." };
  const brut = input as Record<string, unknown>;

  if (!uuidValide(brut.carteId)) return CARTE_INTROUVABLE;
  if (!dateIsoValide(brut.jour)) return { error: "Date invalide." };
  if (typeof brut.heure !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(brut.heure)) {
    return { error: "Choisissez un créneau." };
  }
  const nom = texte(brut.nom);
  if (!nom) return { error: "Le nom du bénéficiaire est nécessaire." };
  const email = typeof brut.email === "string" ? brut.email.trim() : "";
  if (!email || email.length > 254 || !emailValide(email)) {
    return { error: "Adresse email invalide." };
  }
  const telephone = typeof brut.telephone === "string" ? brut.telephone.trim().slice(0, 30) : "";

  const carte = await getCarteCadeau(brut.carteId, supabase);
  if (!carte) return CARTE_INTROUVABLE;

  const creer = () =>
    supabase
      .rpc("creer_reservation_depuis_carte", {
        p_carte_id: carte.id,
        p_praticienne_id: auth.user.id,
        p_jour: brut.jour,
        p_heure_debut: brut.heure,
        p_nom: nom,
        p_email: email,
        p_telephone: telephone || null,
      })
      .single<ReservationCreee>();

  let resultat = await creer();
  // Deadlock sous vraie concurrence : transitoire, on retente une fois.
  if (resultat.error && estDeadlock(resultat.error)) resultat = await creer();

  const { data, error } = resultat;
  if (error) {
    if (error.code === "23P01") return { conflit: true };
    // Index unique « une Réservation active par carte » (0006) : dernier
    // garde-fou derrière le verrou de la carte.
    if (error.code === "23505") return { error: CARTE_INUTILISABLE };
    return { error: messageReservationCarte(error.message ?? "", carte.valableJusquAu) };
  }

  revalider();
  revalidatePath("/admin/reservations");
  revalidatePath("/admin/aujourdhui");

  // Best-effort (les fonctions d'envoi avalent leurs erreurs) mais attendu :
  // un runtime serverless peut couper une promesse laissée en arrière-plan.
  const emailReservation = {
    id: data.id,
    jour: data.jour,
    heureDebut: data.heure_debut,
    heureFin: data.heure_fin,
    nom: data.nom,
    email: data.email,
    telephone: data.telephone,
    icsSequence: data.ics_sequence,
    // Nom figé sur la carte (« Prestation – Variante »).
    prestationNom: carte.soinNom,
    carteCadeauNumero: carte.numero,
  };
  await Promise.all([
    envoyerConfirmation(emailReservation),
    envoyerNotificationPraticienne(emailReservation),
  ]);

  return {};
}
