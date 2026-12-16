# Emails non délivrés et lien de paiement de carte cadeau

Deux manques constatés sur le projet voisin (DirectLoc) et repris ici :

1. Un email client refusé par sa messagerie (adresse mal tapée, filtre
   anti-spam) passait inaperçu : la cliente ne recevait ni confirmation ni
   carte cadeau, et la praticienne ne le savait pas.
2. Une carte cadeau commandée par téléphone ne pouvait être payée qu'au salon.

## Décisions : emails non délivrés

- **Webhook Resend `email.bounced`** sur `/api/webhooks/resend`, signé (Svix,
  `RESEND_WEBHOOK_SECRET`). Sans secret, la route répond 503 et rien ne casse.
- **Tags Resend** posés à chaque email client (`type` + `reservation_id` ou
  `carte_id`) : le webhook sait exactement quel email a été refusé, sans
  deviner d'après l'adresse ou l'objet, et sans table des envois. Les emails
  envoyés à la praticienne n'ont pas de tags.
- **Compte Resend partagé** avec DirectLoc, dont le plan gratuit n'autorise
  qu'un seul webhook : il pointe vers DirectLoc, qui transmet tels quels (corps
  et en-têtes Svix) les refus d'emails partis de `stigey.com` à
  `https://stigey.com/api/webhooks/resend` (`RESEND_WEBHOOK_RELAYS` côté
  DirectLoc). Stigey vérifie donc la signature avec **le même secret** que
  DirectLoc, et ignore par sécurité tout email qui n'est pas parti du domaine
  de `RESEND_FROM_EMAIL`. Limite acceptée : DirectLoc en panne, Stigey ne
  reçoit plus les refus. Avec un plan Resend payant, un webhook propre à
  Stigey (même route) suffirait, avec son propre secret.
- **Emails suivis** : confirmation, report, annulation, rappel, carte cadeau.
- **Quand alerter** : une Réservation tant que le rendez-vous n'est pas passé
  (confirmée ; annulée pour l'email d'annulation) ; une Carte cadeau tant
  qu'elle est Valide. Sinon le refus est ignoré.
- **Alerte** : un email à la praticienne (client, téléphone, rendez-vous ou
  carte, cause), un bandeau rouge sur la fiche et un compteur en haut des pages
  Réservations et Cartes cadeaux. Un refus sans tags (email antérieur, inconnu)
  donne seulement l'email d'alerte. Un refus de l'adresse de la praticienne
  elle-même n'alerte pas (pas de boucle).
- **Une ligne par (cible, type d'email)**, sans historique (table
  `emails_non_delivres`). Elle disparaît quand la praticienne **renvoie**
  l'email (adresse corrigée au passage, email refait depuis l'état actuel) ou le
  **marque comme traité**. Le Report se renvoie comme la confirmation du
  créneau actuel : l'ancien créneau n'est plus connu, l'invitation est la même.

## Décisions : lien de paiement de carte cadeau

- **Vente au salon, « Paiement : au salon / en ligne »**. « Au salon » ne change
  pas. « En ligne » (grisé si Stripe n'est pas configuré) rend l'email de
  l'acheteur obligatoire et lui envoie un **lien de paiement**.
- **La carte n'existe qu'une fois payée** (règle de l'ADR-0011 conservée). En
  attendant, seule une **commande** existe (table `commandes_cartes`), sans
  numéro ni PDF. Rien n'est envoyé d'autre que le lien.
- **Prix figé à la commande** : prix du jour, promotion en cours comprise. Le
  client paie le prix annoncé même si le tarif ou la promotion changent ensuite.
  Le soin (nom, durée) est figé de même.
- **Lien `/carte-cadeau/payer/<jeton>`** (jeton aléatoire, seul justificatif),
  valable **30 jours**. La page montre le récapitulatif, demande l'acceptation des
  CGV cartes cadeaux, puis ouvre Stripe Checkout au clic : le lien ne dépend pas
  de l'expiration (24 h) d'une session Checkout. Une session encore ouverte est
  réutilisée. Commande payée, annulée ou expirée : page claire sans bouton ;
  jeton inconnu : 404.
- **Au paiement** (webhook Stripe, métadonnée `commande_id`) : la carte est créée
  depuis la commande (`enregistrer_carte_de_commande`, idempotente), origine
  `en_ligne`, valable 6 mois **à partir du paiement**. Ensuite, comme un achat en
  ligne : PDF à l'acheteur, facture Stripe, email « carte vendue » à la
  praticienne, page merci. Une commande annulée entre-temps est honorée (le
  paiement a eu lieu) ; un second paiement de la même commande ne crée pas de
  seconde carte et est signalé dans les logs, à rembourser dans Stripe.
- **Suivi dans l'admin** : section « En attente de paiement » de la page Cartes
  cadeaux (expirées comprises), avec Renvoyer (adresse modifiable, lien prolongé
  de 30 jours), Copier le lien (SMS) et Annuler. La carte payée indique « Par lien
  de paiement ». Pas de relance automatique.
- L'email du lien est suivi comme les autres (type `lien_paiement`) : alerte tant
  que la commande n'est ni payée ni annulée.
