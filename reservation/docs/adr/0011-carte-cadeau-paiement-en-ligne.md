# Carte cadeau : seul paiement en ligne du contexte Réservation

Un client doit pouvoir **offrir un soin** : il choisit une Prestation sur le site,
paie en ligne et reçoit un bon cadeau PDF à remettre. Le bénéficiaire appelle
ensuite le salon pour poser son rendez-vous. Jusqu'ici, le contexte Réservation
n'encaissait **rien** en ligne (ADR-0002) et `CONTEXT-MAP.md` renvoyait toute
vente en ligne vers la Boutique (Shopify).

## Décisions

- **La carte vit dans Réservation, pas dans la Boutique.** Elle désigne un soin,
  et le soin est un concept de Réservation. Les cartes cadeaux natives de Shopify
  sont des **montants** utilisables en boutique : il aurait fallu les rapprocher à
  la main d'une Prestation. C'est une **exception assumée** à la frontière de
  `CONTEXT-MAP.md` : la carte cadeau est le **seul** paiement en ligne du contexte.
  La Réservation, elle, reste sans paiement (l'Acompte reste en réserve, ADR-0002).
- **Stripe Checkout** (page hébergée). Pas d'abonnement, seulement des frais par
  transaction : cohérent avec « zéro abonnement » (ADR-0004). Le compte Stripe est
  **au nom de Stigey**. Le développement se fait sur une sandbox Stripe.
- **La carte n'existe qu'une fois le paiement confirmé** (webhook
  `checkout.session.completed`, idempotent). Un paiement abandonné ne laisse aucune
  ligne.
- **Un soin figé, pas un montant.** La carte porte une Prestation (et une Variante
  s'il y en a), avec le nom et le prix **figés à l'achat**, comme une Réservation
  (ADR-0010). Si le soin est modifié ou désactivé, la carte reste honorée telle
  qu'achetée. Pas de montant libre, pas d'échange de soin : une différence de prix
  se règle au salon, hors système. Une case **Offrable** par Prestation, cochée par
  défaut, retire un soin de la vente.
- **Validité de 6 mois** à partir de l'achat, imprimée sur la carte. La praticienne
  peut **prolonger** une carte (le PDF est régénéré). Le rendez-vous doit avoir lieu
  au plus tard à la date de fin de validité.
- **Numéro unique** (`STG-XXXX`) imprimé sur la carte. Le nom de l'acheteur ou du
  bénéficiaire ne suffit pas à identifier une carte : homonymes, plusieurs cartes
  pour la même personne, copie imprimée deux fois.
- **Données collectées.** Acheteur : nom, email (reçoit le PDF), téléphone
  optionnel. Bénéficiaire : **nom seulement**. « Offert par » : texte libre,
  prérempli avec le nom de l'acheteur. Pas de message personnel. L'email et le
  téléphone du bénéficiaire sont saisis par la praticienne au moment de la
  Réservation.
- **Remise à l'acheteur seulement.** Email avec le PDF en pièce jointe, plus le reçu
  et la **facture Stripe** automatique (Stigey est en micro-entreprise : pied de
  facture « TVA non applicable, art. 293 B du CGI »). La praticienne reçoit un email
  à chaque vente. Une carte = un achat = un bénéficiaire.
  L'acheteur peut aussi télécharger le PDF depuis la page merci, pendant 7 jours :
  l'identifiant de session Stripe de l'URL de retour sert de justificatif
  (fonction SQL `carte_de_la_session`, qui ne renvoie que ce qui est imprimé sur la
  carte). Tant que le webhook n'a pas créé la carte, la page attend (30 s au plus).
- **PDF généré depuis le modèle du salon** (fond fourni, valeurs écrites par-dessus :
  pour, offert par, soin, valable jusqu'au, numéro). La mention « prise de
  rendez-vous exclusivement par téléphone » fait partie du modèle.
- **Statuts** : **Valide** → **Utilisée** / **Remboursée**. **Expirée** est
  **calculé** à partir de la date de fin de validité, pas stocké (pas de tâche
  planifiée, comme les Créneaux en ADR-0006).
- **Utilisation depuis l'admin.** La praticienne crée la Réservation **depuis la
  carte** : le soin est imposé, elle choisit un Créneau et saisit les coordonnées du
  bénéficiaire. La Réservation est liée à la carte, qui passe à Utilisée. Une
  **Annulation** remet la carte à Valide (si elle n'a pas expiré). Un **No-show**
  consomme la carte. L'email de confirmation indique « Réglé par carte cadeau ».
- **Vente au salon.** L'admin peut créer une carte vendue sur place (TPE, espèces),
  sans Stripe : même registre, même numéro, même PDF. La facture reste à la charge
  de la praticienne.
- **Rétractation de 14 jours.** Remboursement sur demande si la carte n'est pas
  utilisée. La praticienne rembourse dans le tableau de bord Stripe, puis marque la
  carte Remboursée. Après 14 jours, pas de remboursement. Ces règles sont écrites
  dans des CGV « Cartes cadeaux ».
- **Rattrapage.** Dans l'admin, sur chaque carte : télécharger le PDF et renvoyer
  l'email (avec correction de l'adresse).

## Conséquences

- Premier secret de paiement dans le projet (clé Stripe, secret de webhook) : ils
  restent côté serveur, jamais dans le bundle client.
- `CONTEXT.md` change : nouveau terme **Carte cadeau**. La Réservation reste
  « sans paiement en ligne », sauf qu'elle peut être réglée par une Carte cadeau.
- Pas d'email de relance avant expiration au lancement.
