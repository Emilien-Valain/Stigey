# Plan : promotions

Source des décisions : `docs/adr/0013-promotions.md` et `CONTEXT.md` (Promotion).
Chaque tâche est autonome : lire ce fichier, l'ADR et la section de la tâche
suffit.

## Règles pour chaque sous-agent

Mêmes règles que `docs/plans/cartes-cadeaux.md` (section « Règles pour chaque
sous-agent ») : Next.js 16.5 (lire `node_modules/next/dist/docs/`), vocabulaire de
`CONTEXT.md`, TDD strict contre le Postgres local là où c'est indiqué, jamais
`supabase db reset`, `npm run typecheck && npm run lint && npm test` au vert,
commit en français (`promotions : ...`), **aucun trailer `Co-Authored-By`**.

## Ordre d'exécution

| Vague | Tâches (en parallèle dans une vague) | Durée estimée |
|---|---|---|
| 1 | T1 Base de données | 3 h |
| 2 | T2 Admin promotions · T3 Affichage public · T4 Réservations et cartes | 3 h, 2 h, 3 h |
| 3 | T5 E2E, CGV et vérification finale | 1 h 30 |

## Modèle de données (référence commune)

Migration `0011_promotions.sql`.

Table `promotions` :

| Colonne | Type | Règle |
|---|---|---|
| `id` | uuid pk | |
| `nom` | text | 1 à 80 caractères |
| `nom_public` | boolean default false | affiche le nom sur le site |
| `pourcentage` | int | entre 1 et 90 |
| `debut`, `fin` | date | `debut <= fin`, jours de Paris inclus |
| `created_at`, `updated_at` | timestamptz | |

Table `promotions_prestations` (`promotion_id`, `prestation_id`, pk composite).
Au moins une Prestation par promotion (vérifié dans la RPC d'enregistrement).

**Pas de chevauchement** : contrainte d'exclusion (`btree_gist`) ou trigger qui
refuse deux promotions sur une même Prestation dont les périodes se croisent.
Erreur `promotion_chevauchement` avec le nom du soin et de la promotion en
conflit.

**Prix du jour, à un seul endroit** : fonction `prix_du_jour(prix_centimes,
prestation_id, jour date)` → `(prix_centimes, prix_initial_centimes,
promotion_id)`. Prix réduit = `floor(prix * (100 - pct) / 100 / 100) * 100`
(euro inférieur). Sans promotion : prix inchangé, `promotion_id` nul.

Colonnes ajoutées à `reservations` et `cartes_cadeaux` :
`prix_initial_centimes int null`, `promotion_id uuid null → promotions`.
`prix_centimes` reste le prix réellement dû ou payé.

Suppression d'une promotion : refusée (`promotion_utilisee`) si une Réservation
ou une Carte y est liée (FK sans `on delete`, message traduit dans
`src/lib/db-erreurs.ts`).

Accès : `anon` lit les promotions **en cours** (pour l'affichage) ;
`authenticated` lit et écrit tout.

---

## T1 — Base de données (vague 1) · TDD strict

Fichiers : `supabase/migrations/0011_promotions.sql`, `src/lib/db-erreurs.ts`,
types partagés `src/lib/promotion/types.ts`.

1. Tables, contraintes, RLS et grants ci-dessus.
2. `prix_du_jour` + tests : arrondi (45 € à -15 % → 38 €), bornes de dates
   incluses, aucune promotion, Variante.
3. RPC `enregistrer_promotion(p_donnees jsonb)` (création et modification, liste
   de Prestations remplacée en entier) et `terminer_promotion(p_id)` (fin =
   aujourd'hui à Paris).
4. Brancher `prix_du_jour` dans `creer_reservation`, `creer_reservation_admin`,
   `creer_carte_salon`. `creer_reservation_depuis_carte` **ne change pas**.
5. `enregistrer_carte_payee` reçoit `p_promotion_id` et `p_prix_initial_centimes`
   (venus des métadonnées Stripe) et les fige tels quels.
6. Tests : chevauchement refusé, suppression refusée si utilisée, réservation
   déjà créée inchangée après modification de la promotion.

## T2 — Admin promotions (vague 2)

Fichiers : `src/app/admin/(app)/promotions/*`, `src/lib/actions/promotions-admin.ts`,
lien dans la navigation admin (`src/app/admin/(app)/layout.tsx`).

- Liste : nom, %, période, soins, statut calculé (À venir / En cours / Terminée),
  nombre de réservations et cartes liées.
- Formulaire : nom, case « Afficher le nom sur le site », %, début, fin, soins
  cochés groupés par Catégorie (une case « toute la catégorie » coche ses soins
  actuels, sans règle dynamique).
- Actions : modifier, Terminer maintenant, Supprimer (masqué ou refusé si
  utilisée).

## T3 — Affichage public (vague 2)

Fichiers : `src/lib/catalogue.ts`, `src/lib/data/prestations.ts`,
`src/app/(site)/page.tsx`, `src/app/(site)/prestations/page.tsx`,
`src/components/ReservationFlow.tsx`, `src/app/(site)/carte-cadeau/FormulaireCarteCadeau.tsx`.

- Les données publiques renvoient, par Prestation, la promotion en cours
  (`pourcentage`, `fin`, `nom` si `nom_public`).
- Prix barré + prix réduit + pastille « -20 % jusqu'au 31 janvier » (préfixée du
  nom si public), y compris les fourchettes « dès X € » des Prestations à
  Variantes. Coexiste avec le « Coup de cœur ».
- Tests unitaires de `catalogue.ts` (calcul identique à `prix_du_jour`).

## T4 — Réservations et cartes (vague 2)

Fichiers : `src/lib/actions/cartes-cadeaux-publiques.ts`,
`src/app/api/stripe/webhook/route.ts`, `src/lib/data/reservations.ts`,
`src/lib/data/cartes-cadeaux.ts`, `src/app/admin/(app)/reservations/*`,
`src/app/admin/(app)/cartes-cadeaux/*`.

- Checkout Stripe : prix lu via `prix_du_jour` en base ; `promotion_id` et prix
  initial mis dans les métadonnées de la session, relus par le webhook.
- Admin : « 32 € (au lieu de 40 €, Offre de janvier) » sur réservations et
  cartes ; filtre par promotion dans les réservations.
- Formulaire de réservation admin : le prix affiché tient compte de la promotion.

## T5 — E2E, CGV et vérification finale (vague 3)

- CGV cartes cadeaux (`src/app/(site)/cgv-cartes-cadeaux/page.tsx`) : « une carte
  achetée pendant une promotion est remboursée au prix payé ».
- E2E Playwright : créer une promotion dans l'admin, voir le prix barré sur
  `/prestations`, réserver, retrouver le prix réduit dans l'admin.
- `npm run typecheck && npm run lint && npm test && npm run test:e2e`.
