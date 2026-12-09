# Promotion : un pourcentage daté, appliqué automatiquement

La praticienne veut lancer des offres ponctuelles (« -20 % sur le Diagnostic en
janvier », fête des mères, lancement d'un soin). Les autres usages (remplir les
heures creuses, fidélité, premier soin) sont **hors périmètre** : ils touchent
au calcul des Créneaux (ADR-0006) ou à l'identité du client (Fiche client en
réserve).

## Décisions

- **Automatique, sans code promo.** La Réservation ne se paie pas en ligne : un
  code ne contrôlerait aucun paiement. Le prix réduit s'affiche et s'applique tout
  seul.
- **Un pourcentage seulement.** Il s'applique tel quel à chaque Variante de la
  Prestation. Pas de montant fixe (il peut passer sous 0 €), pas de nouveau prix
  imposé (il faudrait le saisir par Variante).
- **Arrondi à l'euro inférieur.** 45 € à -15 % = 38,25 € → 38 €. L'arrondi joue
  toujours en faveur de la cliente.
- **Une liste de Prestations choisies**, avec toutes leurs Variantes. Pas de
  promotion par Catégorie ni « tout le site » : on coche les soins, et un soin
  ajouté plus tard n'entre pas dans la promotion sans qu'on le choisisse.
- **Dates de début et de fin obligatoires**, comparées à la **date où l'on
  réserve ou achète** (heure de Paris), pas à la date du soin. Le prix affiché
  aujourd'hui est le prix payé, partout, et la page Prestations n'affiche qu'un
  seul prix.
- **Pas de chevauchement.** Une Prestation est dans au plus une promotion à une
  date donnée. L'enregistrement qui en créerait deux est refusé, avec un message
  qui nomme le soin et la promotion déjà en cours.
- **S'applique partout où un prix est fixé** : Réservation en ligne, Réservation
  créée par la praticienne, Carte cadeau achetée en ligne ou vendue au salon. Une
  Réservation créée **depuis une Carte cadeau** n'est pas concernée : le soin est
  déjà payé.
- **Affichage.** Partout où un prix apparaît sur le site : prix barré, prix
  réduit et pastille « -20 % jusqu'au 31 janvier ». La promotion a un nom
  (« Offre de janvier ») et une case **Afficher le nom sur le site**, décochée par
  défaut. Indépendant de la Mise en avant : un soin peut avoir les deux.
- **Figé sur la Réservation et la Carte cadeau** : prix réduit (`prix_centimes`),
  prix initial et lien vers la promotion. L'admin affiche « 32 € (au lieu de
  40 €, Offre de janvier) » et filtre par promotion.
- **Cycle de vie.** Une promotion reste modifiable à tout moment (dates, %, soins).
  Les Réservations et Cartes déjà créées gardent leur prix figé. « Terminer
  maintenant » met la date de fin à aujourd'hui. La suppression n'est possible que
  si aucune Réservation ni Carte ne l'a utilisée.
- **Carte cadeau remboursée au prix payé**, donc au prix réduit si elle a été
  achetée pendant une promotion. C'est écrit dans les CGV « Cartes cadeaux ».

## Conséquences

- `CONTEXT.md` gagne le terme **Promotion**, distinct de la Mise en avant.
- Le prix d'un soin à une date devient une **règle calculée** (tarif − promotion
  active), à un seul endroit en base, utilisée par toutes les RPC de création et
  par l'affichage.
- Achat Stripe : le prix réduit est fixé à l'ouverture du Checkout. Si la
  promotion se termine avant le webhook, la carte garde le prix réellement payé et
  la promotion transmise dans les métadonnées de la session.
