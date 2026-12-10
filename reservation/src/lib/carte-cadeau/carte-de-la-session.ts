import { getStripe } from "@/lib/stripe";
import { createPublicClient } from "@/lib/supabase/public";
import type { CartePourPdf } from "./types";

// Carte cadeau achetée en ligne, retrouvée depuis la page merci grâce à
// l'identifiant de session Stripe Checkout de l'URL de retour (ADR-0011).
// - prete : la carte existe (le webhook est passé) et l'achat date de moins
//   de 7 jours ;
// - en_preparation : Stripe confirme le paiement mais le webhook n'a pas
//   encore créé la carte (quelques secondes, en général) ;
// - indisponible : identifiant malformé ou inconnu, session non payée, ou
//   achat trop ancien. La carte reste dans l'e-mail de l'acheteur.
export type CarteDeLaSession =
  | { statut: "prete"; carte: CartePourPdf }
  | { statut: "en_preparation" }
  | { statut: "indisponible" };

export type StatutCarteDeLaSession = CarteDeLaSession["statut"];

const FORMAT_SESSION = /^cs_(test|live)_[A-Za-z0-9]{10,250}$/;
export const DUREE_ACCES_MS = 7 * 24 * 60 * 60 * 1000; // même délai que la fonction SQL

const INDISPONIBLE = { statut: "indisponible" } as const;

type LigneCarte = {
  numero: string;
  soin_nom: string;
  beneficiaire_nom: string;
  offert_par: string;
  valable_jusqu_au: string;
};

export async function carteDeLaSession(
  sessionId: unknown,
  maintenant: number = Date.now(),
): Promise<CarteDeLaSession> {
  if (typeof sessionId !== "string" || !FORMAT_SESSION.test(sessionId)) return INDISPONIBLE;

  // Lecture anonyme : la fonction SQL ne renvoie que ce qui est imprimé sur
  // la carte, et applique elle-même le délai de 7 jours.
  const { data, error } = await createPublicClient()
    .rpc("carte_de_la_session", { p_session_id: sessionId })
    .maybeSingle<LigneCarte>();
  if (error) throw error;
  if (data) {
    return {
      statut: "prete",
      carte: {
        numero: data.numero,
        soinNom: data.soin_nom,
        beneficiaireNom: data.beneficiaire_nom,
        offertPar: data.offert_par,
        valableJusquAu: data.valable_jusqu_au,
      },
    };
  }

  // Pas de carte : on ne demande à Stripe que dans ce cas (attente du webhook).
  try {
    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    const recente = maintenant - session.created * 1000 < DUREE_ACCES_MS;
    if (session.payment_status === "paid" && recente && session.metadata?.prestation_id) {
      return { statut: "en_preparation" };
    }
  } catch {
    // Session inconnue de Stripe (ou Stripe injoignable) : rien à montrer.
  }
  return INDISPONIBLE;
}
