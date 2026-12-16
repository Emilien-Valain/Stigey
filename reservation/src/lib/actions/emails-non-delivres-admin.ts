"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { libelleSoin } from "@/lib/format";
import { aujourdhuiAParis } from "@/lib/saisie-admin";
import { emailValide, uuidValide } from "@/lib/validation";
import {
  envoyerAnnulation,
  envoyerConfirmation,
  envoyerRappel,
  type ReservationPourEmail,
} from "@/lib/notify/reservation-emails";
import {
  estTypeEmailCarte,
  estTypeEmailCommande,
  estTypeEmailReservation,
  rebondReservationActionnable,
} from "@/lib/emails-non-delivres/regles";
import { renvoyerEmailCarte } from "./cartes-cadeaux-admin";
import { renvoyerLienPaiement } from "./commandes-cartes-admin";
import { NON_CONNECTEE, type ResultatAction } from "./resultat";

// Emails non délivrés (ADR-0015) : « Corriger l'email et renvoyer » et
// « Marquer comme traité ». Joignables en POST direct : session revérifiée,
// entrées validées ici (paramètres `unknown` à dessein).

const INTROUVABLE: ResultatAction = { error: "Cet email non délivré est introuvable (déjà traité ?)." };
const ERREUR_GENERIQUE: ResultatAction = { error: "Une erreur est survenue. Réessayez dans un instant." };

function revalider() {
  revalidatePath("/admin/reservations");
  revalidatePath("/admin/cartes-cadeaux");
}

type Session = Awaited<ReturnType<typeof createClient>>;

export async function marquerEmailTraite(id: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return INTROUVABLE;

  const { error } = await supabase.from("emails_non_delivres").delete().eq("id", id);
  if (error) return ERREUR_GENERIQUE;
  revalider();
  return {};
}

// Renvoie le même type d'email, refait depuis l'état ACTUEL de la Réservation
// ou de la Carte, à l'adresse donnée (corrigée en base si elle a changé).
// Réussi : le refus disparaît (un nouveau refus le recréera).
export async function renvoyerEmailNonDelivre(id: unknown, email: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return INTROUVABLE;
  if (typeof email !== "string" || email.trim().length > 254 || !emailValide(email.trim())) {
    return { error: "Adresse email invalide." };
  }
  const adresse = email.trim();

  const { data: ligne, error } = await supabase
    .from("emails_non_delivres")
    .select("id, type, reservation_id, carte_id, commande_id")
    .eq("id", id)
    .maybeSingle();
  if (error) return ERREUR_GENERIQUE;
  if (!ligne) return INTROUVABLE;

  let resultat: ResultatAction;
  if (ligne.carte_id && estTypeEmailCarte(ligne.type)) {
    // Même chemin que « Renvoyer l'email » de la fiche carte, qui efface aussi le refus.
    resultat = await renvoyerEmailCarte(ligne.carte_id, adresse);
  } else if (ligne.commande_id && estTypeEmailCommande(ligne.type)) {
    // Idem pour le lien de paiement (prolongé de 30 jours au passage).
    resultat = await renvoyerLienPaiement(ligne.commande_id, adresse);
  } else if (ligne.reservation_id && estTypeEmailReservation(ligne.type)) {
    resultat = await renvoyerEmailReservation(supabase, ligne.reservation_id, ligne.type, adresse);
    if (!resultat.error) {
      await supabase.from("emails_non_delivres").delete().eq("id", ligne.id);
    }
  } else {
    return INTROUVABLE;
  }

  revalider();
  return resultat;
}

async function renvoyerEmailReservation(
  supabase: Session,
  reservationId: string,
  type: "confirmation" | "report" | "annulation" | "rappel",
  adresse: string,
): Promise<ResultatAction> {
  const { data: resa, error } = await supabase
    .from("reservations")
    .select(
      "id, jour, heure_debut, heure_fin, nom, email, telephone, statut, ics_sequence, variante_nom, prestations(nom), cartes_cadeaux(numero)",
    )
    .eq("id", reservationId)
    .maybeSingle();
  if (error) return ERREUR_GENERIQUE;
  if (!resa) return { error: "Cette réservation n'existe plus." };
  if (!rebondReservationActionnable(type, resa, aujourdhuiAParis())) {
    return {
      error:
        type === "annulation"
          ? "Le rendez-vous est passé : l'annulation n'a plus lieu d'être envoyée."
          : "Le rendez-vous est passé ou annulé : cet email n'a plus lieu d'être envoyé.",
    };
  }

  if (adresse !== resa.email) {
    const { error: erreurMaj } = await supabase
      .from("reservations")
      .update({ email: adresse })
      .eq("id", reservationId);
    if (erreurMaj) return ERREUR_GENERIQUE;
  }

  const r: ReservationPourEmail = {
    id: resa.id,
    jour: resa.jour,
    heureDebut: resa.heure_debut,
    heureFin: resa.heure_fin,
    nom: resa.nom,
    email: adresse,
    telephone: resa.telephone,
    icsSequence: resa.ics_sequence,
    prestationNom: libelleSoin(
      (resa.prestations as unknown as { nom: string } | null)?.nom ?? "",
      resa.variante_nom,
    ),
    carteCadeauNumero: (resa.cartes_cadeaux as unknown as { numero: string } | null)?.numero ?? null,
  };

  // Le Report se renvoie comme la confirmation du créneau actuel (même
  // invitation calendrier, l'ancien créneau n'est plus connu).
  const envoi =
    type === "annulation"
      ? await envoyerAnnulation(r)
      : type === "rappel"
        ? await envoyerRappel(r)
        : await envoyerConfirmation(r);

  if (envoi === "echec") return { error: "L'email n'est pas parti. Réessayez dans un instant." };
  if (envoi === "non_configure") {
    return { error: "L'envoi d'emails n'est pas configuré sur ce site : rien n'est parti." };
  }
  return {};
}
