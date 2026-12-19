"use server";

import { lireCodeAdmin, messageRefusCode, refusDeLErreur } from "@/lib/promotion/code";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { getCommandeCarte, urlLienPaiement, type CommandeCarte } from "@/lib/data/commandes-cartes";
import { envoyerLienPaiement } from "@/lib/notify/carte-cadeau-emails";
import { texte } from "@/lib/saisie-admin";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { emailValide, uuidValide } from "@/lib/validation";
import { NON_CONNECTEE, type ResultatAction } from "./resultat";

// Lien de paiement d'une Carte cadeau commandée au salon (ADR-0015) : la
// praticienne saisit la commande, l'acheteur reçoit un lien pour payer en
// ligne, la carte naît au paiement (webhook Stripe). Chaque action revérifie
// la session et valide ses entrées (paramètres `unknown` à dessein).

const COMMANDE_INTROUVABLE: ResultatAction = { error: "Cette commande est introuvable." };
const MESSAGE_GENERIQUE = "Une erreur est survenue. Réessayez dans un instant.";
const VENTE_FERMEE = "Le paiement en ligne n'est pas configuré sur ce site : vendez la carte au salon.";
const DUREE_LIEN_MS = 30 * 24 * 60 * 60 * 1000;

type Session = Awaited<ReturnType<typeof createClient>>;

function revalider() {
  revalidatePath("/admin/cartes-cadeaux");
}

function messageCommande(message: string): string {
  if (message.includes("prestation_non_offrable") || message.includes("prestation_introuvable")) {
    return "Ce soin n'est plus proposé en carte cadeau.";
  }
  if (message.includes("variante_invalide")) return "Choisissez une variante de ce soin.";
  if (message.includes("prix_trop_bas")) return "Ce soin est trop peu cher pour un paiement en ligne.";
  if (message.includes("coordonnees_incompletes")) {
    return "Le nom et l'email de l'acheteur, le bénéficiaire et « offert par » sont nécessaires.";
  }
  return MESSAGE_GENERIQUE;
}

export type StatutLien = "envoye" | "non_configure" | "echec";

export type ResultatLien = {
  error?: string;
  commandeId?: string;
  lien?: string;
  email?: StatutLien;
};

// Envoie le lien et note la date d'envoi si Resend l'a accepté.
async function envoyerEtNoter(supabase: Session, commande: CommandeCarte): Promise<StatutLien> {
  const envoi = await envoyerLienPaiement(commande, urlLienPaiement(commande.jeton));
  if (envoi === "envoye") {
    await supabase
      .from("commandes_cartes")
      .update({ lien_envoye_le: new Date().toISOString() })
      .eq("id", commande.id);
  }
  return envoi;
}

// « Vendre une carte » avec « Paiement : en ligne » : même formulaire que la
// vente au salon, email de l'acheteur obligatoire. Soin et prix du jour figés
// sur la commande (creer_commande_carte). La commande reste enregistrée même
// si l'email ne part pas : l'écran le dit et propose de copier le lien.
export async function envoyerLienPaiementCarte(input: unknown): Promise<ResultatLien> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!venteEnLigneOuverte()) return { error: VENTE_FERMEE };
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
  const email = typeof brut.acheteurEmail === "string" ? brut.acheteurEmail.trim() : "";
  if (!email) return { error: "L'email de l'acheteur est nécessaire pour lui envoyer le lien." };
  if (email.length > 254 || !emailValide(email)) return { error: "Adresse email invalide." };
  const telephone =
    typeof brut.acheteurTelephone === "string" ? brut.acheteurTelephone.trim().slice(0, 30) : "";

  const { code, forcer } = lireCodeAdmin(brut);

  const { data, error } = await supabase
    .rpc("creer_commande_carte", {
      p_jeton: randomBytes(24).toString("base64url"),
      p_prestation_id: brut.prestationId,
      p_variante_id: varianteId,
      p_acheteur_nom: acheteurNom,
      p_acheteur_email: email,
      p_acheteur_telephone: telephone || null,
      p_beneficiaire_nom: beneficiaireNom,
      p_offert_par: offertPar,
      p_code: code,
      p_forcer: forcer,
    })
    .single<{ id: string }>();
  if (error) {
    const refus = refusDeLErreur(error);
    return { error: refus !== null ? messageRefusCode(refus) : messageCommande(error.message ?? "") };
  }

  const commande = await getCommandeCarte(data.id, supabase);
  if (!commande) return { error: MESSAGE_GENERIQUE };
  const envoi = await envoyerEtNoter(supabase, commande);

  revalider();
  return { commandeId: commande.id, lien: urlLienPaiement(commande.jeton), email: envoi };
}

// Renvoyer le lien (adresse corrigée au passage) : la commande doit attendre
// son paiement, expirée comprise. Le lien est prolongé de 30 jours.
export async function renvoyerLienPaiement(id: unknown, email: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return COMMANDE_INTROUVABLE;
  if (typeof email !== "string" || email.trim().length > 254 || !emailValide(email.trim())) {
    return { error: "Adresse email invalide." };
  }
  const adresse = email.trim();

  const avant = await getCommandeCarte(id, supabase);
  if (!avant) return COMMANDE_INTROUVABLE;
  if (avant.etat === "payee") return { error: "Cette commande est déjà payée : la carte a été créée." };
  if (avant.etat === "annulee") return { error: "Cette commande est annulée." };

  const expireLe = new Date(Date.now() + DUREE_LIEN_MS).toISOString();
  // Condition répétée dans l'update : un paiement arrivé entre-temps l'emporte.
  const { data, error } = await supabase
    .from("commandes_cartes")
    .update({ acheteur_email: adresse, expire_le: expireLe })
    .eq("id", id)
    .is("carte_id", null)
    .eq("annulee", false)
    .select("id");
  if (error) return { error: MESSAGE_GENERIQUE };
  if (data.length === 0) return { error: "La commande a changé entre-temps : rechargez la page." };

  const envoi = await envoyerEtNoter(supabase, { ...avant, acheteurEmail: adresse, expireLe });
  revalider();
  if (envoi === "echec") return { error: "L'email n'est pas parti. Réessayez dans un instant, ou copiez le lien." };
  if (envoi === "non_configure") {
    return { error: "L'envoi d'emails n'est pas configuré sur ce site : rien n'est parti. Copiez le lien." };
  }
  // Renvoyé : un refus précédent de cet email est réglé (ADR-0015).
  await supabase.from("emails_non_delivres").delete().eq("commande_id", id).eq("type", "lien_paiement");
  return {};
}

// Annuler : le lien ne permet plus de payer. Sans effet sur une commande payée.
export async function annulerCommandeCarte(id: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return COMMANDE_INTROUVABLE;

  const { data, error } = await supabase
    .from("commandes_cartes")
    .update({ annulee: true })
    .eq("id", id)
    .is("carte_id", null)
    .select("id");
  if (error) return { error: MESSAGE_GENERIQUE };
  if (data.length === 0) return { error: "Commande introuvable, ou déjà payée (la carte a été créée)." };

  revalider();
  return {};
}
