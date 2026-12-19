# Code promo : une Promotion réservée à ceux qui ont le code

ADR-0013 avait écarté le code promo : la Réservation ne se paie pas en ligne, un
code ne contrôlerait aucun paiement. Le besoin a changé : la praticienne veut
**cibler un public** (newsletter, Instagram, influenceuse, partenaire, clientes
fidèles) sans afficher l'offre à tout le monde, et savoir quel canal a amené la
Réservation. Le code ne sécurise pas un paiement : il **restreint l'audience**.
Cet ADR remplace la décision « Automatique, sans code promo » d'ADR-0013 ; le
reste d'ADR-0013 tient.

## Décisions

- **Un champ de la Promotion, pas un nouveau concept.** Une Promotion a un
  **Code** facultatif. Vide : automatique et affichée sur les Prestations (comme
  avant). Rempli : invisible sur le site, appliquée seulement si on saisit le
  code. Même pourcentage, même liste de Prestations, mêmes dates (jour où l'on
  réserve ou achète), même prix figé et même règle de prix calculée en base.
- **Pourcentage seulement**, comme ADR-0013.
- **Le code** est choisi par la praticienne (« NOEL20 »), insensible à la casse,
  unique parmi toutes les Promotions, expirées comprises. Modifiable tant que
  personne ne l'a utilisé, verrouillé ensuite.
- **Quantité.** Plafond total facultatif (vide = illimité) et case **Une fois
  par client**, cochée par défaut. Un client = même email **ou** même téléphone
  (pas de compte client ; une Réservation saisie en admin peut n'avoir qu'un
  téléphone, ADR-0012). Pour une Carte cadeau, c'est l'acheteur.
- **Ce qui compte comme une utilisation** : une Réservation ou une Carte cadeau
  non annulée qui porte le code. Une **Annulation** rend l'utilisation, un
  **No-show** la consomme (comme la Carte cadeau, ADR-0011). Un **Report** garde
  le prix et le code figés, sans revérifier dates ni plafonds.
- **Pas de cumul.** Un code peut chevaucher une Promotion automatique sur le même
  soin, et deux codes (deux influenceuses) peuvent viser le même soin : la règle
  de non-chevauchement d'ADR-0013 ne vaut plus qu'entre Promotions
  automatiques. Le **meilleur** pourcentage
  s'applique ; si l'offre en cours est meilleure, la cliente le lit.
- **Où on le saisit** : Réservation en ligne, Carte cadeau en ligne, Réservation
  et Carte cadeau saisies dans l'admin. Pas sur une Réservation créée depuis une
  Carte cadeau (déjà payée).
- **Messages d'échec précis** : inconnu, pas encore commencé, expiré, épuisé,
  déjà utilisé par ce client, ne s'applique pas à ce soin. Le code n'ouvre rien
  de sensible.
- **L'admin peut passer outre** : elle voit la raison (« épuisé : 20/20 ») et un
  bouton **Appliquer quand même**. Le site, jamais.
- **Carte cadeau en ligne** : le code est vérifié à l'ouverture du Checkout et
  compté au webhook. Si le plafond est dépassé entre-temps, la carte garde le
  prix payé (comme une Promotion qui se termine pendant le paiement, ADR-0013).
  Un **Lien de paiement** fige le code sur la commande (ADR-0015).
- **Affichage.** Lien discret « J'ai un code promo » à l'étape récapitulatif du
  tunnel et sur le formulaire de Carte cadeau ; une fois accepté, prix barré,
  prix réduit et « Code NOEL20 : -20 % ». Un lien `?code=NOEL20` préremplit le
  code (lien à copier depuis la Promotion dans l'admin). Les emails (confirmation,
  reçu de carte, alerte praticienne) affichent « 32 € (au lieu de 40 €, code
  NOEL20) ».
- **Admin** : champs Code, Plafond total, Une fois par client ; compteur
  « 12 / 20 utilisations » ; filtre des Réservations par code.

## Conséquences

- `CONTEXT.md` gagne le terme **Code promo** ; « code promo » sort des termes à
  éviter de la Promotion.
- La fonction de prix en base prend un code facultatif et renvoie le meilleur
  pourcentage applicable, ou la raison du refus.
- Le comptage des utilisations se fait dans les RPC de création, sous verrou de
  la Promotion, pour que deux Réservations simultanées ne dépassent pas le
  plafond.
