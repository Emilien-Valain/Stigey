"use server";

import type { AchatCarteInput } from "@/lib/carte-cadeau/types";

// Démarre le paiement Stripe Checkout d'une Carte cadeau et renvoie l'URL de
// la page de paiement. Implémenté par la tâche T3 (docs/plans/cartes-cadeaux.md).
export async function demarrerAchatCarteCadeau(
  input: AchatCarteInput,
): Promise<{ url: string } | { erreur: string }> {
  void input;
  throw new Error("T3 : pas encore implémenté");
}
