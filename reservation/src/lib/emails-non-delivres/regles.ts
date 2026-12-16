// Règles pures des Emails non délivrés (ADR-0015) : types d'email suivis,
// libellés, et quand un refus mérite encore l'attention de la praticienne.

export const TYPES_EMAIL_RESERVATION = ["confirmation", "report", "annulation", "rappel"] as const;
export const TYPES_EMAIL_CARTE = ["carte_cadeau"] as const;
export const TYPES_EMAIL_COMMANDE = ["lien_paiement"] as const;

export type TypeEmailReservation = (typeof TYPES_EMAIL_RESERVATION)[number];
export type TypeEmailCarte = (typeof TYPES_EMAIL_CARTE)[number];
export type TypeEmailCommande = (typeof TYPES_EMAIL_COMMANDE)[number];
export type TypeEmail = TypeEmailReservation | TypeEmailCarte | TypeEmailCommande;

export function estTypeEmailReservation(v: unknown): v is TypeEmailReservation {
  return (TYPES_EMAIL_RESERVATION as readonly unknown[]).includes(v);
}

export function estTypeEmailCarte(v: unknown): v is TypeEmailCarte {
  return (TYPES_EMAIL_CARTE as readonly unknown[]).includes(v);
}

export function estTypeEmailCommande(v: unknown): v is TypeEmailCommande {
  return (TYPES_EMAIL_COMMANDE as readonly unknown[]).includes(v);
}

// « L'email de confirmation n'est pas arrivé » ; bouton « Renvoyer la confirmation ».
export const LIBELLES: Record<TypeEmail, { email: string; renvoi: string }> = {
  confirmation: { email: "L'email de confirmation", renvoi: "la confirmation" },
  // Le Report se renvoie comme une confirmation du créneau actuel : l'ancien
  // créneau n'est plus connu, et l'invitation calendrier est la même.
  report: { email: "L'email de report", renvoi: "la confirmation du nouveau créneau" },
  annulation: { email: "L'email d'annulation", renvoi: "l'annulation" },
  rappel: { email: "Le rappel", renvoi: "le rappel" },
  carte_cadeau: { email: "L'email de la carte cadeau", renvoi: "la carte cadeau" },
  lien_paiement: { email: "L'email du lien de paiement", renvoi: "le lien de paiement" },
};

// Tags Resend posés à chaque email client : le webhook retrouve ainsi l'email
// refusé sans deviner (valeurs : lettres, chiffres, _ et - seulement).
export type TagsEmail =
  | { type: TypeEmailReservation; reservation_id: string }
  | { type: TypeEmailCarte; carte_id: string }
  | { type: TypeEmailCommande; commande_id: string };

export function versTagsResend(tags: TagsEmail): { name: string; value: string }[] {
  return Object.entries(tags).map(([name, value]) => ({ name, value }));
}

// Une Réservation : alerte tant que le rendez-vous n'est pas passé. Le refus
// de l'annulation compte pour une Réservation annulée, les autres pour une
// Réservation confirmée (après une annulation, la confirmation ne compte plus).
export function rebondReservationActionnable(
  type: TypeEmailReservation,
  resa: { statut: string; jour: string },
  aujourdhui: string,
): boolean {
  if (resa.jour < aujourdhui) return false;
  return type === "annulation" ? resa.statut === "annulee" : resa.statut === "confirmee";
}

// Une Carte cadeau : alerte tant qu'elle est Valide (utilisée, expirée ou
// remboursée, l'email ne sert plus).
export function rebondCarteActionnable(carte: { etat: string }): boolean {
  return carte.etat === "valide";
}

// Une commande de carte (lien de paiement) : alerte tant qu'elle n'est ni
// payée ni annulée. Expirée, elle compte encore : « Renvoyer » la prolonge.
export function rebondCommandeActionnable(commande: { etat: string }): boolean {
  return commande.etat === "en_attente" || commande.etat === "expiree";
}
