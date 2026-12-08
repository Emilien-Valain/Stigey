# Email facultatif pour une Réservation saisie par la praticienne

La praticienne peut créer une Réservation depuis l'admin : un client qui appelle,
ou qui reprend rendez-vous au salon. Jusqu'ici `reservations.email` était
obligatoire, parce que le site public envoie toujours une confirmation et le rappel
à 48 h (ADR-0002). Au téléphone, beaucoup de clients ne donnent pas d'email.

## Décisions

- **Email facultatif quand la praticienne saisit la Réservation** (création depuis
  l'admin ou depuis une Carte cadeau). Il faut **au moins un email ou un
  téléphone**, contrôlé en base. Le site public garde l'email obligatoire.
- **Sans email, aucun email client** : ni confirmation, ni Report, ni Annulation,
  ni rappel à 48 h. Le cron du rappel ignore ces Réservations.
- **L'admin signale ces Réservations** (« Sans email » et lien `tel:`) pour que la
  praticienne prévienne le client elle-même.
- **Origine stockée** (`site` / `salon`) sur chaque Réservation, pour comparer les
  taux de No-show selon l'origine.
- **Pas de notification « nouvelle réservation » à la praticienne** quand c'est
  elle qui la crée.

## Pourquoi

Sans cette option, la praticienne inventerait de fausses adresses pour passer le
formulaire. Les emails partiraient dans le vide, et le taux de No-show « avec
rappel » serait faussé : c'est justement la donnée qu'ADR-0002 attend pour décider
d'un Acompte ou de SMS.

## Conséquences

- Les clients sans email ne reçoivent pas de rappel tant qu'il n'y a pas de SMS.
  L'Origine et la mention « Sans email » permettent de mesurer si ça coûte des
  No-shows.
- Les coordonnées d'une Réservation ne se modifient pas encore : pour ajouter un
  email, la praticienne annule et recrée.
