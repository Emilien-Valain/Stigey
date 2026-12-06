"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { getCarteCadeau } from "@/lib/data/cartes-cadeaux";
import { genererPdfCarte } from "@/lib/carte-cadeau/pdf";
import { envoyerCarteCadeau } from "@/lib/notify/carte-cadeau-emails";
import { emailValide, uuidValide } from "@/lib/validation";
import { NON_CONNECTEE, type ResultatAction } from "./resultat";

// Gestion des Cartes cadeaux par la praticienne (ADR-0011) : rattrapage
// (renvoi de l'email), prolongation, remboursement, vente au salon. Chaque
// action est joignable en POST direct : elle revérifie la session et valide
// ses entrées elle-même (les paramètres sont `unknown` à dessein).

const CARTE_INTROUVABLE: ResultatAction = { error: "Cette carte est introuvable." };
const MESSAGE_GENERIQUE = "Une erreur est survenue. Réessayez dans un instant.";
const ERREUR_GENERIQUE: ResultatAction = { error: MESSAGE_GENERIQUE };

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
  if (carte.etat === "utilisee") {
    return { error: "Cette carte a déjà servi pour une réservation : elle ne se rembourse pas." };
  }

  const { data, error } = await supabase
    .from("cartes_cadeaux")
    .update({ remboursee: true })
    .eq("id", id)
    .eq("remboursee", false)
    .select("id");
  if (error) return ERREUR_GENERIQUE;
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

  await envoyerCarteCadeau(carte, await genererPdfCarte(carte));
  return {};
}

export type ResultatVente = { error?: string; carteId?: string; numero?: string };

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

  revalider();
  return { carteId: data.id, numero: data.numero };
}
