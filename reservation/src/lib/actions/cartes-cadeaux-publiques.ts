"use server";

import type { AchatCarteInput } from "@/lib/carte-cadeau/types";
import { getPrestation } from "@/lib/data/prestations";
import { libelleSoin } from "@/lib/format";
import { urlSite } from "@/lib/notify/carte-cadeau-emails";
import { getStripe, type MetadonneesCarte } from "@/lib/stripe";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { emailValide, uuidValide } from "@/lib/validation";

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

  return {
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
  if (soin.prixCentimes < PRIX_MIN_CENTIMES) {
    return { erreur: "Ce soin n'est pas disponible en carte cadeau." };
  }

  const metadata: MetadonneesCarte = {
    prestation_id: achat.prestationId,
    variante_id: achat.varianteId ?? "",
    acheteur_nom: achat.acheteurNom,
    acheteur_email: achat.acheteurEmail,
    acheteur_telephone: achat.acheteurTelephone ?? "",
    beneficiaire_nom: achat.beneficiaireNom,
    offert_par: achat.offertPar,
  };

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
            unit_amount: soin.prixCentimes,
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
