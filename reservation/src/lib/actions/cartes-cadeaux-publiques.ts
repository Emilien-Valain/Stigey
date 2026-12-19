"use server";

import type { AchatCarteInput } from "@/lib/carte-cadeau/types";
import { carteDeLaSession, type StatutCarteDeLaSession } from "@/lib/carte-cadeau/carte-de-la-session";
import { getPrestation } from "@/lib/data/prestations";
import { getCommandeParJeton } from "@/lib/data/commandes-cartes";
import { createServiceClient } from "@/lib/supabase/service";
import { libelleSoin } from "@/lib/format";
import { urlSite } from "@/lib/url-site";
import { getStripe, type MetadonneesCarte } from "@/lib/stripe";
import { createPublicClient } from "@/lib/supabase/public";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { emailValide, uuidValide } from "@/lib/validation";
import { codeBienForme, messageRefusCode, type PrixAvecCode } from "@/lib/promotion/code";

// Bornes des champs libres : elles tiennent sous la limite Stripe de 500
// caractères par valeur de métadonnée, et sur la carte imprimée.
const NOM_MAX = 100;
const EMAIL_MAX = 254;
const TELEPHONE_MAX = 30;
// Montant minimal d'un paiement Stripe en euros.
const PRIX_MIN_CENTIMES = 50;
// Étiquette des sessions dans le tableau de bord Stripe.
const INTEGRATION = "stigey-carte-cadeau-kqzrwmtb";

type Resultat = { url: string } | { erreur: string };

// Métadonnées de la session : celles de la carte, plus la promotion appliquée
// (ADR-0013), relue par le webhook pour la figer sur la carte. Stripe ne
// stocke que du texte.
type MetadonneesSession = MetadonneesCarte & {
  promotion_id?: string;
  prix_initial_centimes?: string;
};

function texte(valeur: unknown): string {
  return typeof valeur === "string" ? valeur.trim() : "";
}

type AchatValide = Omit<AchatCarteInput, "cgvAcceptees">;

// Server Action joignable en POST direct : on ne fait confiance à rien de ce
// qu'envoie le client.
function valider(input: AchatCarteInput): AchatValide | { erreur: string } {
  if (typeof input !== "object" || input === null) return { erreur: "Formulaire invalide." };

  const prestationId = texte(input.prestationId);
  const varianteId = texte(input.varianteId) || null;
  if (!uuidValide(prestationId) || (varianteId !== null && !uuidValide(varianteId))) {
    return { erreur: "Soin introuvable." };
  }

  const acheteurNom = texte(input.acheteurNom);
  const acheteurEmail = texte(input.acheteurEmail);
  const acheteurTelephone = texte(input.acheteurTelephone) || null;
  const beneficiaireNom = texte(input.beneficiaireNom);
  const offertPar = texte(input.offertPar);
  const code = texte(input.code).toUpperCase() || null;

  if (!acheteurNom || !beneficiaireNom || !offertPar) {
    return { erreur: "Merci de renseigner votre nom, celui du bénéficiaire et « Offert par »." };
  }
  if ([acheteurNom, beneficiaireNom, offertPar].some((v) => v.length > NOM_MAX)) {
    return { erreur: `Les noms ne doivent pas dépasser ${NOM_MAX} caractères.` };
  }
  if (acheteurEmail.length > EMAIL_MAX || !emailValide(acheteurEmail)) {
    return { erreur: "Adresse email invalide." };
  }
  if (acheteurTelephone !== null && acheteurTelephone.length > TELEPHONE_MAX) {
    return { erreur: "Numéro de téléphone invalide." };
  }
  if (input.cgvAcceptees !== true) {
    return { erreur: "Merci d'accepter les conditions générales de vente des cartes cadeaux." };
  }
  if (code !== null && !codeBienForme(code)) {
    return { erreur: messageRefusCode("code_inconnu") };
  }

  return {
    code,
    prestationId,
    varianteId,
    acheteurNom,
    acheteurEmail,
    acheteurTelephone,
    beneficiaireNom,
    offertPar,
  };
}

// Nom et prix du soin, lus en base (jamais envoyés par le client). La
// Prestation doit être active et offrable, la Variante active.
async function soinVendable(
  prestationId: string,
  varianteId: string | null,
): Promise<{ nom: string; prixCentimes: number } | { erreur: string }> {
  const prestation = await getPrestation(prestationId);
  if (!prestation || !prestation.offrable) {
    return { erreur: "Ce soin n'est pas disponible en carte cadeau." };
  }

  if (prestation.variantes.length > 0) {
    const variante = prestation.variantes.find((v) => v.id === varianteId);
    if (!variante) return { erreur: "Merci de choisir une formule pour ce soin." };
    return { nom: libelleSoin(prestation.nom, variante.nom), prixCentimes: variante.prixCentimes };
  }

  if (varianteId !== null || prestation.prixCentimes == null) {
    return { erreur: "Soin introuvable." };
  }
  return { nom: prestation.nom, prixCentimes: prestation.prixCentimes };
}

// Prix du jour (ADR-0013) : le tarif moins la promotion en cours, ou le Code
// promo s'il est meilleur (ADR-0016), calculé en base par prix_avec_code, la
// même règle que pour les Réservations. Le code est compté au webhook.
async function prixDuJour(prixCentimes: number, achat: AchatValide): Promise<PrixAvecCode> {
  const { data, error } = await createPublicClient()
    .rpc("prix_avec_code", {
      p_prix_centimes: prixCentimes,
      p_prestation_id: achat.prestationId,
      p_code: achat.code ?? null,
      p_email: achat.acheteurEmail,
      p_telephone: achat.acheteurTelephone,
    })
    .single<PrixAvecCode>();
  if (error) throw error;
  return data;
}

// Démarre le paiement Stripe Checkout d'une Carte cadeau et renvoie l'URL de
// la page de paiement. La carte n'est créée qu'au webhook, une fois le
// paiement confirmé (ADR-0011).
export async function demarrerAchatCarteCadeau(input: AchatCarteInput): Promise<Resultat> {
  // Stripe pas encore configuré : l'achat en ligne est fermé, même en POST direct.
  if (!venteEnLigneOuverte()) {
    return { erreur: "L'achat en ligne n'est pas encore ouvert. Appelez le salon pour offrir un soin." };
  }
  const achat = valider(input);
  if ("erreur" in achat) return achat;

  const soin = await soinVendable(achat.prestationId, achat.varianteId);
  if ("erreur" in soin) return soin;

  let prix: PrixAvecCode;
  try {
    prix = await prixDuJour(soin.prixCentimes, achat);
  } catch (erreur) {
    console.error("[carte cadeau] prix du jour illisible", erreur);
    return { erreur: "Le paiement n'a pas pu démarrer. Merci de réessayer dans un instant." };
  }
  if (prix.refus !== null && prix.refus !== "offre_en_cours_meilleure") {
    return { erreur: messageRefusCode(prix.refus, soin.nom) };
  }
  if (prix.prix_centimes < PRIX_MIN_CENTIMES) {
    return { erreur: "Ce soin n'est pas disponible en carte cadeau." };
  }

  const metadata: MetadonneesSession = {
    prestation_id: achat.prestationId,
    variante_id: achat.varianteId ?? "",
    acheteur_nom: achat.acheteurNom,
    acheteur_email: achat.acheteurEmail,
    acheteur_telephone: achat.acheteurTelephone ?? "",
    beneficiaire_nom: achat.beneficiaireNom,
    offert_par: achat.offertPar,
  };
  if (prix.promotion_id !== null && prix.prix_initial_centimes !== null) {
    metadata.promotion_id = prix.promotion_id;
    metadata.prix_initial_centimes = String(prix.prix_initial_centimes);
  }

  const site = urlSite();
  try {
    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      locale: "fr",
      customer_email: achat.acheteurEmail,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: prix.prix_centimes,
            product_data: { name: `Carte cadeau – ${soin.nom}` },
          },
        },
      ],
      // Facture Stripe automatique ; Stigey est en micro-entreprise.
      invoice_creation: {
        enabled: true,
        invoice_data: { footer: "TVA non applicable, art. 293 B du CGI" },
      },
      metadata,
      integration_identifier: INTEGRATION,
      success_url: `${site}/carte-cadeau/merci?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/carte-cadeau?prestation=${achat.prestationId}`,
    });

    if (!session.url) throw new Error("Session Checkout sans URL.");
    return { url: session.url };
  } catch (erreur) {
    console.error("[carte cadeau] création de la session Checkout impossible", erreur);
    return { erreur: "Le paiement n'a pas pu démarrer. Merci de réessayer dans un instant." };
  }
}

// Page merci : la carte est-elle prête à télécharger ? Appelée toutes les
// 2 s tant que le webhook ne l'a pas créée. Ne renvoie que le statut : le PDF
// passe par /carte-cadeau/merci/pdf.
export async function statutCarteDeLaSession(sessionId: string): Promise<StatutCarteDeLaSession> {
  if (!venteEnLigneOuverte()) return "indisponible";
  try {
    return (await carteDeLaSession(sessionId)).statut;
  } catch (erreur) {
    console.error("[carte-cadeau] statut de la session indisponible", erreur);
    return "indisponible";
  }
}

// Lien de paiement d'une carte commandée au salon (ADR-0015) : ouvre la page
// Stripe Checkout de la commande, au prix figé à la commande. Le jeton du lien
// est le seul justificatif. Une session encore ouverte est réutilisée (pas de
// double paiement depuis deux onglets). La carte naît au webhook.
export async function payerCommandeCarte(jeton: unknown, cgvAcceptees: unknown): Promise<Resultat> {
  if (!venteEnLigneOuverte()) {
    return { erreur: "Le paiement en ligne n'est pas disponible. Appelez le salon." };
  }
  if (typeof jeton !== "string") return { erreur: "Ce lien de paiement n'est pas valable." };
  if (cgvAcceptees !== true) {
    return { erreur: "Merci d'accepter les conditions générales de vente des cartes cadeaux." };
  }

  try {
    const commande = await getCommandeParJeton(jeton);
    if (!commande) return { erreur: "Ce lien de paiement n'est pas valable." };
    if (commande.etat === "payee") return { erreur: "Cette carte cadeau est déjà payée." };
    if (commande.etat !== "en_attente") {
      return { erreur: "Ce lien de paiement n'est plus valable. Appelez le salon." };
    }

    const stripe = getStripe();
    if (commande.stripeSessionId) {
      const ouverte = await stripe.checkout.sessions.retrieve(commande.stripeSessionId);
      if (ouverte.status === "open" && ouverte.url) return { url: ouverte.url };
    }

    const site = urlSite();
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      locale: "fr",
      customer_email: commande.acheteurEmail,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: commande.prixCentimes,
            product_data: { name: `Carte cadeau – ${commande.soinNom}` },
          },
        },
      ],
      invoice_creation: {
        enabled: true,
        invoice_data: { footer: "TVA non applicable, art. 293 B du CGI" },
      },
      metadata: { commande_id: commande.id },
      integration_identifier: INTEGRATION,
      success_url: `${site}/carte-cadeau/merci?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/carte-cadeau/payer/${commande.jeton}`,
    });
    if (!session.url) throw new Error("Session Checkout sans URL.");

    const { error } = await createServiceClient()
      .from("commandes_cartes")
      .update({ stripe_checkout_session_id: session.id })
      .eq("id", commande.id);
    if (error) console.error("[carte cadeau] session de la commande non notée", error);
    return { url: session.url };
  } catch (erreur) {
    console.error("[carte cadeau] paiement de la commande impossible", erreur);
    return { erreur: "Le paiement n'a pas pu démarrer. Merci de réessayer dans un instant." };
  }
}
