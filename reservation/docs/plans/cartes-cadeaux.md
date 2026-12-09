# Plan : cartes cadeaux

Source des décisions : `docs/adr/0011-carte-cadeau-paiement-en-ligne.md` et
`CONTEXT.md` (Carte cadeau, Offrable). Ce plan découpe le travail en tâches
confiables à des sous-agents. Chaque tâche est autonome : lire ce fichier, l'ADR
et la section de la tâche suffit.

## Règles pour chaque sous-agent

- Lire `AGENTS.md` : Next.js 16.5 a des API différentes de ce que tu connais.
  Avant de toucher une route, une Server Action ou `next.config.ts`, lire le guide
  correspondant dans `node_modules/next/dist/docs/`.
- Vocabulaire de `CONTEXT.md` (Carte cadeau, Prestation, Variante, Réservation...).
  Code, commentaires et UI en français, comme le reste du projet.
- Tests selon ADR-0007 : chaque fonctionnalité arrive avec ses tests. Les parties
  marquées **TDD strict** : test d'intégration écrit avant le code, contre le
  Postgres local (`npm run db:test:start`), jamais de mock de la base.
- Avant de rendre la main : `npm run typecheck && npm run lint && npm test` au vert.
- Mise en place du worktree : il peut partir d'un vieux commit. Faire d'abord
  `git merge --ff-only main`. Puis, dans `reservation/` : lien symbolique vers
  `/home/richard/Projects/Stigey/reservation/.tools-venv` (le hook semgrep en a
  besoin), **copie** (pas un lien) de `node_modules` avec
  `cp -a --reflink=auto /home/richard/Projects/Stigey/reservation/node_modules .`
  (Turbopack refuse un `node_modules` hors du projet : `next build` et donc
  `npm run test:e2e` échouent avec un lien), copie de `.env.local` (jamais
  commitée), `npx next typegen`.
- Base locale partagée (Supabase déjà démarrée) : ne jamais lancer `supabase db
  reset` ni `supabase stop` ; appliquer une nouvelle migration avec
  `npx supabase migration up`. Les tests doivent créer leurs propres données et ne
  pas dépendre de l'absence de données des autres.
- Ne toucher **que** les fichiers listés dans la tâche (plus ses tests). Un besoin
  hors liste : le signaler dans le rapport, ne pas le faire.
- Commit sur sa branche, message en français au format du dépôt
  (`cartes cadeaux : ...`). **Aucun trailer `Co-Authored-By`.**
- Rapport final : fichiers modifiés, ce qui marche, ce qui reste ouvert.

## Ordre d'exécution

| Vague | Tâches (en parallèle dans une vague) | Durée estimée |
|---|---|---|
| 0 | T0 Contrats (orchestrateur, pas de sous-agent) | 20 min |
| 1 | T1 Base de données · T2 PDF · T4 Emails | 3 h, 2 h, 1 h 30 |
| 2 | T3 Paiement Stripe · T5 Pages publiques · T6 Case Offrable · T7 Admin cartes | 3 h, 3 h, 1 h, 4 h |
| 3 | T8 Réservation depuis une carte | 4 h |
| 4 | T9 E2E et vérification finale | 2 h |

Chaque sous-agent travaille dans son propre worktree (`isolation: "worktree"`).
L'orchestrateur fusionne les branches à la fin de chaque vague, puis relance les
tests avant la vague suivante.

## Modèle de données (référence commune)

Table `cartes_cadeaux` (migration `0006_cartes_cadeaux.sql`, créée par T1) :

| Colonne | Type | Règle |
|---|---|---|
| `id` | uuid pk | |
| `numero` | text unique | `STG-` + 4 caractères de `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, généré en base |
| `prestation_id` | uuid → prestations | |
| `variante_id` | uuid → variantes_prestations, null | |
| `soin_nom` | text | figé, ex. « Coiffage – Tresses » (`libelleSoin`) |
| `duree_minutes` | int > 0 | figée |
| `prix_centimes` | int ≥ 0 | montant réellement payé |
| `acheteur_nom` | text | requis |
| `acheteur_email` | text null | requis si `origine = 'en_ligne'` |
| `acheteur_telephone` | text null | |
| `beneficiaire_nom` | text | requis, imprimé après « pour » |
| `offert_par` | text | requis, imprimé après « offert par » |
| `valable_jusqu_au` | date | achat (heure de Paris) + 6 mois |
| `origine` | text | `'en_ligne'` ou `'salon'` |
| `stripe_checkout_session_id` | text unique null | idempotence du webhook |
| `remboursee` | boolean default false | seul statut stocké |
| `created_at`, `updated_at` | timestamptz | |

`reservations.carte_cadeau_id` uuid null → `cartes_cadeaux`, avec un index unique
partiel `where statut <> 'annulee'` : une seule Réservation active par carte.

`prestations.offrable` boolean not null default true.

**L'état d'une carte est calculé, jamais stocké**, dans la vue `cartes_cadeaux_etat`
(colonne `etat`), dans cet ordre :
1. `remboursee` → `'remboursee'`
2. une Réservation liée avec `statut <> 'annulee'` existe → `'utilisee'`
   (un No-show compte comme utilisée, une Annulation remet la carte à valide)
3. `valable_jusqu_au < date du jour à Paris` → `'expiree'`
4. sinon `'valide'`

Accès : aucun pour `anon`. `authenticated` (praticienne) : lecture et écriture via
RLS. Le webhook écrit avec le client service role, via une RPC.

---

## T0 — Contrats (orchestrateur, vague 0)

Petit socle commun, pour que les tâches parallèles parlent le même langage.

1. `npm install stripe pdf-lib @pdf-lib/fontkit` (fait une seule fois, pour éviter
   des conflits sur `package-lock.json`).
2. Créer `src/lib/carte-cadeau/types.ts` :
   ```ts
   export type EtatCarte = "valide" | "utilisee" | "expiree" | "remboursee";
   export type OrigineCarte = "en_ligne" | "salon";
   export type CarteCadeau = {
     id: string;
     numero: string;            // "STG-7K4P"
     prestationId: string;
     varianteId: string | null;
     soinNom: string;           // figé
     dureeMinutes: number;      // figée
     prixCentimes: number;
     acheteurNom: string;
     acheteurEmail: string | null;
     acheteurTelephone: string | null;
     beneficiaireNom: string;
     offertPar: string;
     valableJusquAu: string;    // "YYYY-MM-DD"
     origine: OrigineCarte;
     etat: EtatCarte;
     reservationId: string | null; // Réservation active liée, s'il y en a
     createdAt: string;
   };
   // Ce qui est imprimé sur le PDF.
   export type CartePourPdf = Pick<CarteCadeau,
     "numero" | "soinNom" | "beneficiaireNom" | "offertPar" | "valableJusquAu">;
   // Formulaire d'achat (public) et de vente au salon (admin).
   export type AchatCarteInput = {
     prestationId: string;
     varianteId: string | null;
     acheteurNom: string;
     acheteurEmail: string;
     acheteurTelephone: string | null;
     beneficiaireNom: string;
     offertPar: string;
     cgvAcceptees: boolean;
   };
   ```
3. Créer `src/lib/actions/cartes-cadeaux-publiques.ts` avec la signature, corps
   `throw new Error("T3")` :
   `export async function demarrerAchatCarteCadeau(input: AchatCarteInput): Promise<{ url: string } | { erreur: string }>`
4. Commit `cartes cadeaux : contrats partagés et dépendances`.

---

## T1 — Base de données (vague 1) · TDD strict

**But** : tout le stockage et les règles en base.

**Fichiers** : `supabase/migrations/0006_cartes_cadeaux.sql`,
`src/lib/cartes-cadeaux.integration.test.ts`, `src/lib/data/cartes-cadeaux.ts`
(nouveau), `src/lib/data/prestations.ts` (ajout de `offrable`),
`supabase/seed.sql` (2 ou 3 cartes de démo).

**À faire** :
1. Table, colonnes, index et vue décrits dans « Modèle de données ». Triggers
   `set_updated_at`, RLS et grants comme dans `0004` / `0005`.
2. `generer_numero_carte()` : tire un numéro et réessaie en cas de collision.
3. RPC `enregistrer_carte_payee(p_session_id text, p_prestation_id uuid,
   p_variante_id uuid, p_prix_centimes int, p_acheteur_nom text, p_acheteur_email text,
   p_acheteur_telephone text, p_beneficiaire_nom text, p_offert_par text)
   returns cartes_cadeaux` : `security definer`, exécutable **uniquement** par
   `service_role`. Elle fige `soin_nom` et `duree_minutes` depuis la Prestation ou
   la Variante (même si elles sont désactivées), calcule `valable_jusqu_au`,
   `origine = 'en_ligne'`. **Idempotente** : un second appel avec le même
   `p_session_id` renvoie la carte existante sans en créer une autre.
4. RPC `creer_carte_salon(...)` : mêmes champs sans session Stripe, prix = tarif
   actuel du soin, `origine = 'salon'`, `security invoker` pour `authenticated`.
5. `prestations.offrable` (défaut true) ; `enregistrer_prestation` lit
   `p_donnees ->> 'offrable'` (null = true).
6. `src/lib/data/cartes-cadeaux.ts` : `getCartesCadeaux()`, `getCarteCadeau(id)`,
   et une fonction qui mappe une ligne de la vue vers `CarteCadeau`.
   `src/lib/data/prestations.ts` : champ `offrable` sur `Prestation`.

**Tests d'intégration (avant le code)** : idempotence du webhook (2 appels = 1
carte) ; numéro unique et au bon format ; soin figé après modification ou
désactivation de la Prestation ; `valable_jusqu_au` = achat + 6 mois ; les 4 états
de la vue (y compris Annulation → valide, No-show → utilisee) ; une seule
Réservation active par carte (index) ; `anon` ne lit rien ; `anon` ne peut pas
appeler `enregistrer_carte_payee` ; `offrable` passe par `enregistrer_prestation`.

---

## T2 — Génération du PDF (vague 1)

**But** : `genererPdfCarte(carte: CartePourPdf): Promise<Uint8Array>`, une fonction
pure, sans base ni réseau.

**Fichiers** : `src/lib/carte-cadeau/pdf.ts`, `src/lib/carte-cadeau/pdf.test.ts`,
`src/lib/carte-cadeau/modele/` (fond + polices), `next.config.ts` seulement si
c'est nécessaire pour embarquer les fichiers dans la fonction serverless (lire la
doc Next sur le file tracing).

**À faire** :
1. Fond provisoire : rasteriser `~/Downloads/Bon cadeau carte cadeau.pdf` en PNG
   à 300 dpi (`pdftoppm -png -r 300`), puis compresser (viser moins de 1,5 Mo).
   Le vrai modèle, sans bandes blanches, arrivera plus tard : il ne doit changer
   **qu'un fichier et un objet de configuration**.
2. Police des valeurs : une Google Font serif proche des libellés (Cormorant
   Garamond ou Gloock, licence OFL), fichier TTF dans `modele/`, embarqué avec
   `@pdf-lib/fontkit`.
3. Un seul objet `MISE_EN_PAGE` (position x/y, taille, couleur ivoire des libellés)
   pour chaque valeur : après « pour », « offert par : », « Soin : », « valable
   jusqu'au : », et le numéro en petit sous la date. Page de 432 × 288 pt.
4. Date au format « 6 juin 2027 ». Un texte trop long est réduit en taille, jamais
   coupé ni débordant.
5. Script `scripts/apercu-carte.mjs` qui écrit un exemple dans le scratchpad, pour
   vérifier visuellement. Ouvrir le résultat et l'inspecter avant de rendre la main.

**Tests** : le PDF se génère, fait une page de 432 × 288 pt et contient les valeurs
(extraction de texte) ; un nom long ne lève pas d'erreur.

---

## T4 — Emails (vague 1)

**Fichiers** : `src/lib/notify/carte-cadeau-emails.ts` (nouveau),
`src/lib/notify/reservation-emails.ts` (une modification seulement, voir 3),
tests associés.

**À faire** (réutiliser `emailShell` et la charte de `reservation-emails.ts` ;
exporter `emailShell` si besoin) :
1. `envoyerCarteCadeau(carte: CarteCadeau, pdf: Uint8Array)` : à `acheteurEmail`,
   avec le PDF en pièce jointe `carte-cadeau-STG-XXXX.pdf`. Contenu : récapitulatif,
   validité, « le bénéficiaire prend rendez-vous par téléphone au salon », rappel
   de la rétractation de 14 jours avec un lien vers les CGV. Ne fait rien si
   `acheteurEmail` est null.
2. `envoyerNotificationCarteVendue(carte: CarteCadeau)` : à la praticienne,
   « Nouvelle carte cadeau vendue », avec numéro, soin, acheteur, bénéficiaire.
3. `ReservationPourEmail` reçoit `carteCadeauNumero?: string | null`. S'il est
   présent, la confirmation affiche « Réglé par carte cadeau n° STG-XXXX ».
4. Même politique que l'existant : best-effort, erreurs loggées, jamais remontées.

**Tests** : rendu HTML (présence du numéro, de la mention, de la pièce jointe)
avec un client Resend simulé.

---

## T3 — Paiement Stripe (vague 2) · dépend de T1, T2, T4

**Fichiers** : `supabase/migrations/0007_carte_envoyee.sql`, `src/lib/stripe.ts`, `src/lib/actions/cartes-cadeaux-publiques.ts`
(remplacer le stub de T0), `src/app/api/stripe/webhook/route.ts`,
`.env.local.example`, tests.

Charger d'abord le skill `stripe:stripe-best-practices`.

**À faire** :
1. `src/lib/stripe.ts` : client à partir de `STRIPE_SECRET_KEY` (serveur
   uniquement). Documenter `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` dans
   `.env.local.example`.
2. `demarrerAchatCarteCadeau` : valider l'entrée (emails, champs requis, CGV
   cochées, Prestation **active et offrable**, Variante valide). Le prix vient de
   la **base**, jamais du client. Créer une session Checkout :
   - `mode: "payment"`, `locale: "fr"`, `customer_email`, une ligne `price_data`
     en EUR nommée « Carte cadeau – {soin} » ;
   - `invoice_creation.enabled: true` avec le pied de page
     « TVA non applicable, art. 293 B du CGI » ;
   - `metadata` : tous les champs d'`AchatCarteInput` sauf les CGV ;
   - `success_url` vers `/carte-cadeau/merci`, `cancel_url` vers `/carte-cadeau`.
   Renvoyer `{ url }`.
3. Webhook : vérifier la signature (corps brut). Sur `checkout.session.completed`
   avec `payment_status = "paid"` : appeler `enregistrer_carte_payee` (client
   service role), puis générer le PDF, `envoyerCarteCadeau` et
   `envoyerNotificationCarteVendue`. Envoyer les emails **une seule fois** :
   migration `0007_carte_envoyee.sql` qui ajoute `cartes_cadeaux.carte_envoyee_le
   timestamptz` ; le webhook « réserve » l'envoi par un `update ... set
   carte_envoyee_le = now() where id = $1 and carte_envoyee_le is null returning id`
   atomique, et n'envoie que s'il a obtenu la ligne. Appliquer la migration avec
   `npx supabase migration up` (jamais `db reset` : la base locale est partagée
   avec les autres tâches en cours). Répondre 200 vite ; 400 si la signature est
   invalide.

**Tests** : webhook avec un événement signé localement
(`stripe.webhooks.generateTestHeaderString`) contre la base locale : la carte est
créée, la relivraison ne crée pas de doublon et n'envoie pas d'email, une signature
invalide donne 400. Validation de l'action : prix pris en base, soin non offrable
refusé.

---

## T5 — Pages publiques (vague 2) · dépend de T1 (données), du contrat T0

**Fichiers** : `src/app/(site)/carte-cadeau/page.tsx` (+ composant client du
formulaire), `src/app/(site)/carte-cadeau/merci/page.tsx`,
`src/app/(site)/cgv-cartes-cadeaux/page.tsx`, `src/components/Header.tsx`,
`src/components/Footer.tsx`, `src/app/(site)/prestations/page.tsx` (bouton),
tests. Charger le skill `impeccable:impeccable` pour respecter la direction
visuelle (ADR-0003).

**À faire** :
1. `/carte-cadeau` : les Prestations offrables, groupées par Catégorie dans l'ordre
   choisi par la praticienne ; choix de Variante si besoin ; prix et durée affichés.
   `?prestation=<id>` présélectionne un soin. Formulaire : acheteur (nom, email,
   téléphone optionnel), bénéficiaire (nom), « Offert par » prérempli avec le nom
   de l'acheteur tant qu'il n'a pas été modifié, case CGV obligatoire. Bouton
   « Payer {prix} » → `demarrerAchatCarteCadeau` → redirection vers Stripe.
   Erreurs affichées sous le formulaire.
2. Rappels visibles : validité de 6 mois, rendez-vous par téléphone, carte envoyée
   par email à l'acheteur.
3. `/carte-cadeau/merci` : « Paiement reçu, la carte arrive par email dans quelques
   minutes », téléphone du salon.
4. `/cgv-cartes-cadeaux` : validité de 6 mois (prolongation possible à la
   discrétion du salon), rendez-vous par téléphone uniquement, soin non échangeable,
   rétractation de 14 jours si la carte n'est pas utilisée, pas de remboursement
   ensuite, carte perdue après expiration, « TVA non applicable, art. 293 B du
   CGI ». **Brouillon à faire valider par le propriétaire** : le signaler dans le
   rapport.
5. Lien « Carte cadeau » dans le Header et le Footer ; bouton « Offrir ce soin » sur
   chaque Prestation offrable de `/prestations` → `/carte-cadeau?prestation=<id>`.

**Tests** : composant du formulaire (préremplissage d'« Offert par », CGV
obligatoires, Variante obligatoire) avec Testing Library ; l'action est simulée.

---

## T6 — Case « Offrable » dans l'admin (vague 2) · dépend de T1

**Fichiers** : `src/app/admin/(app)/prestations/PrestationsClient.tsx`,
`src/lib/validation.ts` (`PrestationValidee.offrable`),
`src/lib/actions/prestations-admin.ts`, tests de validation.

**À faire** : une case « Offrable en carte cadeau » dans le formulaire de
Prestation, cochée par défaut, transmise à `enregistrer_prestation`. Un petit
indicateur dans la liste pour les soins non offrables.

**Tests** : `validation.test.ts` (offrable absent = true).

---

## T7 — Admin « Cartes cadeaux » (vague 2) · dépend de T1, T2, T4

**Fichiers** : `src/app/admin/(app)/cartes-cadeaux/page.tsx` (+ composant client),
`src/app/admin/(app)/cartes-cadeaux/[id]/pdf/route.ts`,
`src/lib/actions/cartes-cadeaux-admin.ts`, `src/components/admin/AdminShell.tsx`
(entrée de menu), tests.

**À faire** :
1. Liste : numéro, soin, bénéficiaire, acheteur, date de fin de validité, état
   (puce de statut comme `StatusChip`). Filtre par état, recherche par numéro ou
   par nom. Les cartes valides d'abord.
2. Détail (modale) avec les actions, chacune via une Server Action qui vérifie la
   session :
   - **Télécharger le PDF** : route authentifiée, PDF généré à la demande (jamais
     stocké) ;
   - **Renvoyer l'email**, avec correction possible de `acheteurEmail` ;
   - **Prolonger** : nouvelle date, forcément plus tardive ;
   - **Marquer remboursée** : seulement si l'état est `valide` ou `expiree`, avec
     confirmation (« Rembourser d'abord dans Stripe ») ;
   - un emplacement vide `{/* T8 : créer la réservation */}` à l'endroit où ira le
     bouton de T8.
3. **Vendre une carte au salon** : même formulaire que le public (email de
   l'acheteur facultatif), `creer_carte_salon`, puis proposer le téléchargement du
   PDF et l'envoi de l'email si un email est saisi.

**Tests** : actions (prolongation refusée si la date est antérieure, remboursement
refusé si la carte est utilisée) contre la base locale ; un test e2e minimal dans
`e2e/admin.spec.ts` : la page liste les cartes du seed.

---

## T8 — Réservation depuis une carte (vague 3) · TDD strict · dépend de T1, T4, T7

**Fichiers** : migration `0008_reservation_depuis_carte.sql`,
`src/lib/actions/cartes-cadeaux-admin.ts` (ajout),
`src/app/admin/(app)/cartes-cadeaux/` (le bouton à l'emplacement laissé par T7),
`src/lib/data/reservations.ts` et `src/app/admin/(app)/reservations/ReservationsClient.tsx`
(afficher « Carte cadeau STG-XXXX » sur une Réservation liée), tests.

**À faire** :
1. RPC `creer_reservation_depuis_carte(p_carte_id, p_praticienne_id, p_jour,
   p_heure_debut, p_nom, p_email, p_telephone) returns reservations`,
   `security invoker`, pour `authenticated` : verrouille la carte (`for update`),
   refuse si l'état n'est pas `valide` (`carte_indisponible`) ou si `p_jour >
   valable_jusqu_au` (`carte_expiree_a_cette_date`). Durée et prix **figés de la
   carte**, Variante figée. Insère avec `carte_cadeau_id`. Un conflit de créneau
   reste le `23P01` de la contrainte d'exclusion (ADR-0001).
2. `listerCreneauxPourCarte(carteId, jour)` : même calcul que
   `listerCreneauxPourReport`, avec la durée de la carte, limité aux jours jusqu'à
   `valable_jusqu_au`.
3. UI : bouton « Créer la réservation » sur une carte valide → choix du jour puis
   du Créneau → nom (prérempli avec le bénéficiaire), email (requis), téléphone →
   confirmation. Envoie `envoyerConfirmation` avec `carteCadeauNumero` (invitation
   .ics comprise), et la notification à la praticienne comme une Réservation
   normale.
4. Annulation, Report, Honorée, No-show : rien à coder, l'état de la carte suit (vue
   de T1). Vérifier en test.

**Tests d'intégration (avant le code)** : création OK, la carte passe à
`utilisee` ; double création refusée (concurrence : deux appels simultanés, un seul
réussit) ; date au-delà de la validité refusée ; carte remboursée ou expirée
refusée ; annulation → la carte redevient `valide` et peut resservir ; no-show →
reste `utilisee` ; Créneau déjà pris → `23P01`.

---

## T9 — E2E et vérification finale (vague 4)

**Fichiers** : `e2e/carte-cadeau.spec.ts`, corrections mineures signalées.

1. E2E public : `/carte-cadeau` → choisir un soin à variantes → remplir → vérifier
   la redirection vers `checkout.stripe.com` (sans payer). Puis simuler le webhook
   signé → la carte apparaît dans l'admin → créer la Réservation depuis la carte →
   elle apparaît dans les Réservations avec le numéro.
2. `npm run build`, `npm run check:bundle-size`, `npm run semgrep` : aucune clé
   Stripe dans le bundle client.
3. Relecture croisée avec l'ADR-0011 : chaque décision a son code et son test.
   Liste des écarts dans le rapport.

## Hors plan (à faire par l'humain)

- Créer le vrai compte Stripe (tutoriel : https://claude.ai/artifact/8q1qUj4iXpzB5tcvRrzfTh),
  puis renseigner les clés et le webhook de production dans Vercel.
- Fournir le modèle Canva définitif et le nom des polices : remplacer le fond et
  `MISE_EN_PAGE` dans `src/lib/carte-cadeau/`.
- Faire valider le texte des CGV.
