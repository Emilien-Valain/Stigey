import type Stripe from "stripe";
import { genererPdfCarte } from "@/lib/carte-cadeau/pdf";
import { getCarteCadeau } from "@/lib/data/cartes-cadeaux";
import { envoyerCarteCadeau, envoyerNotificationCarteVendue } from "@/lib/notify/carte-cadeau-emails";
import { getStripe, secretWebhook, type MetadonneesCarte } from "@/lib/stripe";
import { createServiceClient } from "@/lib/supabase/service";
import { uuidValide } from "@/lib/validation";

// Webhook Stripe des Cartes cadeaux (ADR-0011) : la carte n'existe qu'une fois
// le paiement confirmé. Écoute checkout.session.completed, et
// checkout.session.async_payment_succeeded pour un moyen de paiement différé
// (la session est alors encore « unpaid » au premier évènement).
//
// Relivraisons : enregistrer_carte_payee est idempotente (une session = une
// carte) et les emails ne partent qu'une fois, grâce à carte_envoyee_le
// (migration 0007). Toute erreur avant l'envoi répond 500 : Stripe relivre.

const EVENEMENTS_PAIEMENT = new Set<string>([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
]);

function reponse(statut: number, message: string) {
  return Response.json({ message }, { status: statut });
}

export async function POST(request: Request) {
  let secret: string;
  try {
    secret = secretWebhook();
  } catch (erreur) {
    console.error("[stripe] webhook non configuré", erreur);
    return reponse(500, "webhook non configuré");
  }

  // La signature porte sur le corps brut : surtout ne pas le parser avant.
  const corps = await request.text();
  const signature = request.headers.get("stripe-signature") ?? "";

  let evenement: Stripe.Event;
  try {
    evenement = getStripe().webhooks.constructEvent(corps, signature, secret);
  } catch {
    return reponse(400, "signature invalide");
  }

  if (!EVENEMENTS_PAIEMENT.has(evenement.type)) {
    return reponse(200, "ignoré");
  }

  const session = evenement.data.object as Stripe.Checkout.Session;
  if (session.payment_status !== "paid") {
    // Paiement différé pas encore encaissé : async_payment_succeeded suivra.
    return reponse(200, "en attente du paiement");
  }

  try {
    await enregistrerEtEnvoyer(session);
  } catch (erreur) {
    console.error(`[stripe] session ${session.id} non traitée`, erreur);
    return reponse(500, "erreur de traitement");
  }
  return reponse(200, "ok");
}

function lireMetadonnees(session: Stripe.Checkout.Session): MetadonneesCarte | null {
  const m = session.metadata ?? {};
  if (!m.prestation_id || !m.acheteur_nom || !m.acheteur_email || !m.beneficiaire_nom || !m.offert_par) {
    return null;
  }
  return {
    prestation_id: m.prestation_id,
    variante_id: m.variante_id ?? "",
    acheteur_nom: m.acheteur_nom,
    acheteur_email: m.acheteur_email,
    acheteur_telephone: m.acheteur_telephone ?? "",
    beneficiaire_nom: m.beneficiaire_nom,
    offert_par: m.offert_par,
  };
}

// Promotion appliquée à l'ouverture du Checkout (ADR-0013). Elle est figée
// telle quelle, même si elle s'est terminée depuis : la carte garde le prix
// payé et la promotion de l'achat. Valeurs malformées : ignorées.
function lirePromotion(session: Stripe.Checkout.Session): {
  promotionId: string | null;
  prixInitialCentimes: number | null;
} {
  const m = session.metadata ?? {};
  const prixInitial = Number(m.prix_initial_centimes);
  if (!m.promotion_id || !uuidValide(m.promotion_id) || !Number.isInteger(prixInitial) || prixInitial <= 0) {
    return { promotionId: null, prixInitialCentimes: null };
  }
  return { promotionId: m.promotion_id, prixInitialCentimes: prixInitial };
}

// Carte d'une commande prise au salon et payée par lien (ADR-0015) : soin et
// prix figés sur la commande. Sinon, carte achetée sur le site (métadonnées
// du formulaire). Renvoie l'id de la carte, ou null si la session n'est pas
// une carte cadeau.
async function enregistrerCarte(
  session: Stripe.Checkout.Session,
  supabase: ReturnType<typeof createServiceClient>,
): Promise<string | null> {
  const commandeId = session.metadata?.commande_id;
  if (commandeId) {
    if (!uuidValide(commandeId)) {
      console.warn(`[stripe] session ${session.id} : commande_id invalide, ignorée`);
      return null;
    }
    const { data, error } = await supabase
      .rpc("enregistrer_carte_de_commande", {
        p_commande_id: commandeId,
        p_session_id: session.id,
        p_prix_centimes: session.amount_total ?? 0,
      })
      .single<{ id: string; stripe_checkout_session_id: string | null }>();
    if (error) throw error;
    if (data.stripe_checkout_session_id !== session.id) {
      // Commande déjà payée par une autre session : second paiement à rembourser.
      console.error(
        `[stripe] commande ${commandeId} payée deux fois (session ${session.id}) : rembourser ce paiement dans Stripe`,
      );
    }
    return data.id;
  }

  const metadonnees = lireMetadonnees(session);
  if (!metadonnees) {
    // Session payée qui ne vient pas du formulaire de carte cadeau : rien à faire.
    console.warn(`[stripe] session ${session.id} sans métadonnées de carte cadeau, ignorée`);
    return null;
  }

  const promotion = lirePromotion(session);
  const { data: ligne, error } = await supabase
    .rpc("enregistrer_carte_payee", {
      p_session_id: session.id,
      p_prestation_id: metadonnees.prestation_id,
      p_variante_id: metadonnees.variante_id || null,
      // Le montant réellement payé, pas le tarif du moment.
      p_prix_centimes: session.amount_total ?? 0,
      p_acheteur_nom: metadonnees.acheteur_nom,
      p_acheteur_email: metadonnees.acheteur_email,
      p_acheteur_telephone: metadonnees.acheteur_telephone || null,
      p_beneficiaire_nom: metadonnees.beneficiaire_nom,
      p_offert_par: metadonnees.offert_par,
      p_promotion_id: promotion.promotionId,
      p_prix_initial_centimes: promotion.prixInitialCentimes,
    })
    .single<{ id: string }>();
  if (error) throw error;
  return ligne.id;
}

async function enregistrerEtEnvoyer(session: Stripe.Checkout.Session) {
  const supabase = createServiceClient();
  const carteId = await enregistrerCarte(session, supabase);
  if (!carteId) return;

  // Réserve l'envoi : une seule livraison obtient la ligne.
  const { data: reservee, error: erreurReservation } = await supabase
    .from("cartes_cadeaux")
    .update({ carte_envoyee_le: new Date().toISOString() })
    .eq("id", carteId)
    .is("carte_envoyee_le", null)
    .select("id");
  if (erreurReservation) throw erreurReservation;
  if (!reservee || reservee.length === 0) return; // déjà envoyée

  try {
    const carte = await getCarteCadeau(carteId, supabase);
    if (!carte) throw new Error(`carte ${carteId} introuvable`);
    const pdf = await genererPdfCarte(carte);
    // Best-effort : ces deux fonctions loggent leurs erreurs sans les lever.
    const envoi = await envoyerCarteCadeau(carte, pdf);
    await envoyerNotificationCarteVendue(carte);
    // La carte n'est pas partie : l'admin doit le voir (« jamais envoyée ») pour
    // la renvoyer. La vente reste valable, Stripe n'a rien à relivrer.
    if (envoi !== "envoye") {
      await supabase.from("cartes_cadeaux").update({ carte_envoyee_le: null }).eq("id", carteId);
    }
  } catch (erreur) {
    // Rien n'est parti : on libère la réservation pour que la relivraison réessaie.
    await supabase.from("cartes_cadeaux").update({ carte_envoyee_le: null }).eq("id", carteId);
    throw erreur;
  }
}
