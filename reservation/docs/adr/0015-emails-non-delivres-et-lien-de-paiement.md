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
- **Compte Resend partagé** avec DirectLoc : chaque webhook reçoit les refus
  des deux sites. Celui de Stigey ignore tout email qui n'est pas parti du
  domaine de `RESEND_FROM_EMAIL` (et DirectLoc fait de même de son côté).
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
