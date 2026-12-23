# Thème Liquid sur Skeleton et configuration de lancement

La Boutique (ADR-0001) est construite sur **Shopify**. On l'habille d'un thème
Liquid écrit à partir de **Skeleton** (`Shopify/skeleton-theme`), aux couleurs du
site de réservation. Elle est servie sur `shop.stigey.com`.

## Compte : boutique de développement Partner, puis transfert

La boutique est créée comme **boutique de développement** depuis le compte
Partner du développeur. Elle est gratuite pendant le développement. Elle est
**transférée à la cliente** à la fin. La cliente choisit alors un forfait payant.
Le compte Partner reste collaborateur pour la maintenance. Le domaine
`shop.stigey.com` n'est branché qu'après le transfert, car un forfait payant
est nécessaire.

## Thème : Skeleton plutôt que Horizon ou Dawn

Skeleton est un thème minimal : on écrit nous-mêmes chaque section. C'est plus de
travail au départ. En échange, il n'y a pas de code à dé-construire, et on peut
adapter le thème à nos besoins sans lutter contre un thème complet.

- **CSS natif** avec des variables CSS, **sans étape de build** : pas de
  Tailwind, pas de bundler, pas de `node_modules` dans le thème.
- **Éditable par la cliente** : chaque section a un `{% schema %}` avec des
  réglages et des blocs, et les pages sont des templates JSON. Seule la mise en
  page est figée dans le code.
- **Charte commune** avec la réservation : Bodoni Moda (titres), Lato (texte),
  ivory `#fff6e3`, coffee `#200a09`, brownred `#99262b`, cottonrose `#f1bfc1`,
  sunflower `#f1bf53`, taupe, clay, sand, latte. Chaque site garde sa propre
  navigation, avec un lien croisé « Boutique » ↔ « Réserver un soin ».
- **Français seul**, avec les textes dans `locales/fr.default.json`.
- On part de **Skeleton v1.0.0** (tag stable), **pas** de la branche `main`.
  Depuis juillet 2026, `main` est une developer preview (tags `{% block %}`
  et `{% partial %}`, sans sections ni templates JSON). Elle ne marche que sur
  une boutique de dev créée avec cette preview, et la cliente ne pourrait
  presque rien modifier dans l'éditeur.
- Le thème vit dans `boutique/theme/`. On développe avec `shopify theme dev` et
  on publie avec `shopify theme push`. Pas d'intégration GitHub.

## Lancement

- **Catalogue** : le produit héros et ses déclinaisons, soit moins de 5
  produits. La page d'accueil est centrée sur ce produit.
- **Fiche cosmétique** : metafields produit pour les ingrédients (INCI), le mode
  d'emploi, les précautions et la contenance, affichés en accordéons.
- **Paiement** : Shopify Payments, qui tourne déjà sur Stripe. Brancher Stripe
  comme passerelle tierce ajouterait une commission Shopify sur chaque vente.
- **Livraison** : en France (Colissimo, point relais, retrait en boutique) et à
  l'international, notamment en Afrique (Colissimo International). Décision
  révisée le 23/12/2026 : le lancement en France seule est abandonné. Hors UE,
  les droits de douane sont à la charge du destinataire (CGV art. 4). La barre
  de livraison offerte du panier ne s'affiche que pour la France.
- **Boutique physique** : Shopify POS Lite, avec Tap to Pay ou un lecteur
  Shopify. Le stock est commun avec la vente en ligne.
- **Comptes clients** : les nouveaux comptes Shopify, facultatifs et sans mot de
  passe.
- **E-mails de commande** : les e-mails Shopify par défaut, avec le logo et les
  couleurs Stigey.
- **Statistiques** : les statistiques Shopify natives seules, donc pas de
  bandeau cookies de suivi.
- **Pages légales** : générées par Shopify (CGV, rétractation de 14 jours,
  mentions légales, confidentialité), puis validées par la cliente.
- **Lien avec la réservation** : des liens croisés entre les deux sites, et un
  QR code imprimé en cabine qui ouvre la boutique avec un code promo de première
  commande.

## Alternatives écartées

- **Horizon ou Dawn** : thèmes complets, rapides à habiller, mais plus lourds à
  adapter à nos besoins.
- **Stripe en passerelle directe** : commission Shopify en plus, et pas de Shop
  Pay.
- **PostHog ou GA sur la boutique** : demande un bandeau de consentement. À
  réévaluer si les statistiques Shopify ne suffisent pas.
