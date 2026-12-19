// Sous vraie concurrence (deux clients qui écrivent en même temps sur le
// créneau), Postgres peut renvoyer un deadlock (40P01) au lieu d'une
// violation propre de la contrainte d'exclusion (23P01) — les deux
// transactions se verrouillent l'une l'autre pendant la vérification de
// l'index GiST, indépendamment du fait que les créneaux se chevauchent
// réellement. Un deadlock est transitoire : la retenter une fois suffit.
export function estDeadlock(error: { code?: string } | null | undefined): boolean {
  return error?.code === "40P01";
}

// Messages lisibles pour la praticienne. Les erreurs métier sont levées par
// les triggers/fonctions de 0004_categories_prestations.sql et
// 0005_variantes_prestations.sql ; toute autre
// erreur reste générique : le détail SQL ne sort jamais vers le client.
export function messageCatalogue(error: { message?: string }): string {
  const message = error.message ?? "";
  if (message.includes("categorie_non_vide")) {
    return "Cette catégorie contient encore des soins : déplacez-les ou supprimez-les d'abord.";
  }
  if (message.includes("ordre_incomplet")) {
    return "Le catalogue a changé entre-temps : rechargez la page puis réessayez.";
  }
  if (message.includes("categorie_inactive")) {
    return "Cette catégorie n'existe plus : choisissez-en une autre.";
  }
  if (message.includes("variantes_insuffisantes")) {
    return "Ajoutez au moins deux variantes, ou aucune.";
  }
  if (message.includes("duree_prix_requis")) {
    return "La durée et le prix sont nécessaires.";
  }
  if (
    message.includes("prestation_introuvable") ||
    message.includes("variante_introuvable") ||
    message.includes("question_introuvable")
  ) {
    return "Cette prestation a changé entre-temps : rechargez la page puis réessayez.";
  }
  return "Une erreur est survenue. Réessayez dans un instant.";
}

// Messages des promotions (0011_promotions.sql). `details` est le champ
// PostgREST (`detail` côté Postgres) : pour un chevauchement, un JSON
// { soin, promotion } qui nomme le soin et la promotion déjà présente.
export function messagePromotion(error: { message?: string; details?: string | null }): string {
  const message = error.message ?? "";
  if (message.includes("promotion_chevauchement")) {
    try {
      const { soin, promotion } = JSON.parse(error.details ?? "") as {
        soin?: string;
        promotion?: string;
      };
      if (soin && promotion) {
        return `Le soin « ${soin} » est déjà dans la promotion « ${promotion} » à ces dates.`;
      }
    } catch {
      // Détail illisible : message sans les noms.
    }
    return "Un de ces soins est déjà dans une autre promotion à ces dates.";
  }
  if (message.includes("promotion_utilisee")) {
    return "Cette promotion a déjà servi à une réservation ou une carte cadeau : elle ne peut plus être supprimée. Utilisez « Terminer maintenant ».";
  }
  if (message.includes("promotion_sans_prestation")) {
    return "Choisissez au moins un soin.";
  }
  if (message.includes("promotion_pourcentage_invalide")) {
    return "La réduction doit être comprise entre 1 et 90 %.";
  }
  if (message.includes("promotion_dates_invalides")) {
    return "Indiquez une date de début et une date de fin, la fin après le début.";
  }
  if (message.includes("promotion_nom_invalide")) {
    return "Le nom est nécessaire (80 caractères au plus).";
  }
  if (message.includes("code_promo_invalide")) {
    return "Le code doit faire de 3 à 30 caractères : lettres, chiffres, tiret ou tiret bas, sans espace.";
  }
  if (message.includes("code_promo_deja_pris")) {
    return "Ce code existe déjà dans une autre promotion (même terminée). Choisissez-en un autre.";
  }
  if (message.includes("code_promo_verrouille")) {
    return "Ce code a déjà été utilisé : il ne peut plus changer. Le reste de la promotion reste modifiable.";
  }
  if (message.includes("plafond_invalide")) {
    return "Le nombre d'utilisations doit être d'au moins 1, ou vide pour illimité.";
  }
  if (message.includes("promotion_a_venir")) {
    return "Cette promotion n'a pas encore commencé : supprimez-la plutôt.";
  }
  if (message.includes("promotion_introuvable") || message.includes("prestation_introuvable")) {
    return "Les données ont changé entre-temps : rechargez la page puis réessayez.";
  }
  return "Une erreur est survenue. Réessayez dans un instant.";
}
