import type { SupabaseClient } from "@supabase/supabase-js";
import { libelleSoin } from "@/lib/format";
import { aujourdhuiAParis } from "@/lib/saisie-admin";
import { uuidValide } from "@/lib/validation";
import { envoyerAlerteEmailNonDelivre } from "@/lib/notify/alerte-email-non-delivre";
import { domaineExpedition, praticienneEmail } from "@/lib/notify/resend";
import {
  estTypeEmailCarte,
  estTypeEmailCommande,
  estTypeEmailReservation,
  rebondCarteActionnable,
  rebondCommandeActionnable,
  rebondReservationActionnable,
} from "./regles";
import { domaineDe, type Rebond } from "./webhook";

// Un email refusé (ADR-0015) : retrouvé par ses tags Resend, enregistré s'il
// compte encore (rendez-vous à venir, carte valide), et la praticienne est
// prévenue par email. Sans tags (email non reconnu) : alerte simple.

export type IssueRebond =
  | "autre_domaine" // parti d'un autre domaine du compte Resend partagé
  | "praticienne" // c'est l'adresse de la praticienne qui a refusé : pas d'alerte en boucle
  | "non_actionnable" // rendez-vous passé ou annulé, carte plus valide
  | "alerte" // enregistré et praticienne prévenue
  | "alerte_sans_cible"; // email non reconnu : praticienne prévenue seulement

export async function traiterRebond(rebond: Rebond, supabase: SupabaseClient): Promise<IssueRebond> {
  if (domaineDe(rebond.expediteur) !== domaineExpedition()) return "autre_domaine";

  const adresse = rebond.destinataires[0];
  if (rebond.destinataires.every((a) => a === praticienneEmail().toLowerCase())) {
    console.error(`[resend] email « ${rebond.sujet} » refusé par l'adresse de la praticienne : ${rebond.raison}`);
    return "praticienne";
  }
  const base = { adresse, sujet: rebond.sujet, raison: rebond.raison, temporaire: rebond.temporaire };
  const { type, reservation_id: reservationId, carte_id: carteId, commande_id: commandeId } = rebond.tags;

  if (estTypeEmailReservation(type) && uuidValide(reservationId)) {
    const { data: resa, error } = await supabase
      .from("reservations")
      .select("id, jour, heure_debut, statut, nom, telephone, variante_nom, prestations(nom)")
      .eq("id", reservationId)
      .maybeSingle();
    if (error) throw error;
    if (resa) {
      if (!rebondReservationActionnable(type, resa, aujourdhuiAParis())) return "non_actionnable";
      await noter(supabase, { type, reservationId, carteId: null, commandeId: null, ...base });
      await envoyerAlerteEmailNonDelivre({
        type,
        ...base,
        client: { nom: resa.nom, telephone: resa.telephone },
        contexte: {
          genre: "reservation",
          jour: resa.jour,
          heure: resa.heure_debut,
          soin: libelleSoin(
            (resa.prestations as unknown as { nom: string } | null)?.nom ?? "",
            resa.variante_nom,
          ),
        },
      });
      return "alerte";
    }
  }

  if (estTypeEmailCarte(type) && uuidValide(carteId)) {
    const { data: carte, error } = await supabase
      .from("cartes_cadeaux_etat")
      .select("id, numero, soin_nom, acheteur_nom, acheteur_telephone, etat")
      .eq("id", carteId)
      .maybeSingle();
    if (error) throw error;
    if (carte) {
      if (!rebondCarteActionnable(carte)) return "non_actionnable";
      await noter(supabase, { type, reservationId: null, carteId, commandeId: null, ...base });
      await envoyerAlerteEmailNonDelivre({
        type,
        ...base,
        client: { nom: carte.acheteur_nom, telephone: carte.acheteur_telephone },
        contexte: { genre: "carte", numero: carte.numero, soin: carte.soin_nom },
      });
      return "alerte";
    }
  }

  if (estTypeEmailCommande(type) && uuidValide(commandeId)) {
    const { data: commande, error } = await supabase
      .from("commandes_cartes_etat")
      .select("id, soin_nom, acheteur_nom, acheteur_telephone, etat")
      .eq("id", commandeId)
      .maybeSingle();
    if (error) throw error;
    if (commande) {
      if (!rebondCommandeActionnable(commande)) return "non_actionnable";
      await noter(supabase, { type, reservationId: null, carteId: null, commandeId, ...base });
      await envoyerAlerteEmailNonDelivre({
        type,
        ...base,
        client: { nom: commande.acheteur_nom, telephone: commande.acheteur_telephone },
        contexte: { genre: "commande", soin: commande.soin_nom },
      });
      return "alerte";
    }
  }

  await envoyerAlerteEmailNonDelivre({ type: null, ...base });
  return "alerte_sans_cible";
}

async function noter(
  supabase: SupabaseClient,
  r: {
    type: string;
    reservationId: string | null;
    carteId: string | null;
    commandeId: string | null;
    adresse: string;
    sujet: string;
    raison: string;
    temporaire: boolean;
  },
) {
  const { error } = await supabase.rpc("noter_email_non_delivre", {
    p_type: r.type,
    p_reservation_id: r.reservationId,
    p_carte_id: r.carteId,
    p_commande_id: r.commandeId,
    p_adresse: r.adresse,
    p_sujet: r.sujet,
    p_raison: r.raison || null,
    p_temporaire: r.temporaire,
  });
  if (error) throw error;
}
