# Plan : réservation créée par la praticienne

Source des décisions : séance de questions du 2026-12-07 (Q1 à Q12, résumées
ci-dessous) et `CONTEXT.md` (Réservation, Créneau, Carte cadeau). Ce plan découpe
le travail en tâches confiables à des sous-agents. Chaque tâche est autonome : lire
ce fichier et la section de la tâche suffit.

## Décisions

| # | Décision |
|---|---|
| Q1 | Bouton « Nouvelle réservation » sur `/admin/reservations` uniquement, dans une modale (comme le Report). |
| Q2 | Email **facultatif** pour une Réservation créée par la praticienne ; il faut au moins un email ou un téléphone. Le site public garde l'email obligatoire. |
| Q3 | Seulement les Créneaux calculés libres (ADR-0006). Pas de forçage. |
| Q4 | Seulement une Prestation active (et sa Variante active), au prix et à la durée du catalogue. |
| Q5 | À partir d'aujourd'hui (heure de Paris) ; jamais dans le passé. |
| Q6 | Pas d'email « nouvelle réservation » à la praticienne quand c'est elle qui crée. |
| Q7 | Sans email : aucun email client (confirmation, Report, Annulation, rappel 48 h). |
| Q8 | Sans email : mention « Sans email » et lien `tel:` dans la liste et sur « Aujourd'hui ». |
| Q9 | Nouvelle colonne `origine` (`site` / `salon`) et filtre « Origine » dans l'admin. |
| Q10 | Parcours Carte cadeau aligné : email facultatif, plus de notification à la praticienne. |
| Q11 | Pas d'autocomplétion depuis les anciens clients (proche de la Fiche client, ADR-0005). |
| Q12 | Pas de modification des coordonnées d'une Réservation existante. |

## Règles pour chaque sous-agent

- Lire `AGENTS.md` : Next.js 16.5 a des API différentes de ce que tu connais.
  Avant de toucher une Server Action ou une route, lire le guide correspondant dans
  `node_modules/next/dist/docs/`.
- Vocabulaire de `CONTEXT.md` (Réservation, Prestation, Variante, Créneau, Carte
  cadeau...). Code, commentaires et UI en français, comme le reste du projet.
- Tests selon ADR-0007. Les parties marquées **TDD strict** : test d'intégration
  écrit avant le code, contre le Postgres local (`npm run db:test:start`), jamais de
  mock de la base.
- Avant de rendre la main : `npm run typecheck && npm run lint && npm test` au vert.
- Mise en place du worktree : faire d'abord `git merge --ff-only main`. Puis, dans
  `reservation/` : lien symbolique vers
  `/home/richard/Projects/Stigey/reservation/.tools-venv`, **copie** (pas un lien)
  de `node_modules` avec `cp -a --reflink=auto
  /home/richard/Projects/Stigey/reservation/node_modules .` (Turbopack refuse un
  `node_modules` hors du projet : `next build` et `npm run test:e2e` échouent avec
  un lien), copie de `.env.local` (jamais commitée), `npx next typegen`.
- Base locale partagée : ne jamais lancer `supabase db reset` ni `supabase stop` ;
  appliquer une migration avec `npx supabase migration up`. Les tests créent leurs
  propres données.
- Ne toucher **que** les fichiers listés dans la tâche (plus ses tests). Un besoin
  hors liste : le signaler dans le rapport.
- Commit sur sa branche, message en français au format du dépôt
  (`réservations : ...`). **Aucun trailer `Co-Authored-By`.**
- Rapport final : fichiers modifiés, ce qui marche, ce qui reste ouvert.

## Ordre d'exécution

| Vague | Tâches (en parallèle dans une vague) | Durée estimée |
|---|---|---|
| 0 | T0 Contrats et docs (orchestrateur) | 20 min |
| 1 | T1 Base de données | 1 h 30 |
| 2 | T2 Emails et rappel · T3 Affichage admin sans email + origine | 45 min, 1 h |
| 3 | T4 Création depuis l'admin · T5 Carte cadeau alignée | 2 h, 45 min |
| 4 | T6 E2E et vérification finale | 1 h |

Total : environ une demi-journée à une journée selon les reprises.

## Modèle de données (référence commune)

Migration `0010_reservation_par_la_praticienne.sql` (créée par T1) :

| Changement | Règle |
|---|---|
| `reservations.email` | devient `null` autorisé. Le `check` de format existant reste (il passe sur `null`). |
| nouveau `check` | `email is not null or telephone is not null` |
| `reservations.origine` | `text not null default 'site' check (origine in ('site', 'salon'))` |
| reprise de données | `update reservations set origine = 'salon' where carte_cadeau_id is not null` |

Une chaîne vide n'est jamais stockée : le code et les RPC passent `''` à `null`
(`nullif(btrim(...), '')`).

Le Report modifie la ligne existante (`update`) : `origine` et `email` sont
conservés, rien à faire.

---

## T0 — Contrats et docs (orchestrateur, vague 0)

**Fichiers** : `CONTEXT.md`, `docs/adr/0012-email-facultatif-cote-salon.md`
(nouveau), `src/lib/data/reservations.ts` (types seulement).

1. `CONTEXT.md`, entrée **Réservation** : elle est créée par le client sur le site,
   ou par la praticienne depuis l'admin (téléphone, au salon) ; dans ce cas l'email
   est facultatif. Ajouter **Origine** (`site` / `salon`), _Avoid_ : canal, source.
2. ADR-0012 : contexte (clients au téléphone sans email, faux emails qui
   fausseraient les données de no-show d'ADR-0002), décision (Q2, Q7, Q8),
   conséquence (pas de rappel pour ces clients tant qu'il n'y a pas de SMS).
3. Types : `email: string | null` et `origine: "site" | "salon"` sur
   `ReservationAvecPrestation` et le type détaillé ; `origine` ajouté au `select`.
   Corriger les erreurs de type que ça révèle **seulement** par `?? ""` provisoire,
   commenté `// T2/T3`, pour que la branche compile.

---

## T1 — Base de données (vague 1) · TDD strict

**Fichiers** : `supabase/migrations/0010_reservation_par_la_praticienne.sql`,
`src/lib/actions/reservations-admin.integration.test.ts` (ajouts),
`supabase/seed.sql` (une Réservation `salon` sans email, une avec).

**À faire** :
1. Changements de schéma décrits dans « Modèle de données ».
2. RPC `creer_reservation_admin(p_prestation_id uuid, p_variante_id uuid,
   p_praticienne_id uuid, p_jour date, p_heure_debut time, p_nom text,
   p_email text, p_telephone text) returns reservations` :
   `security invoker`, `set search_path = public`, exécutable par `authenticated`
   et `service_role` seulement (`revoke ... from public, anon`).
   - Même logique Prestation / Variante que `creer_reservation` (0005) : Prestation
     active, Variante active obligatoire si la Prestation en a, interdite sinon ;
     durée, prix et `variante_nom` du catalogue.
   - `p_jour < (now() at time zone 'Europe/Paris')::date` → `jour_passe`.
   - Nom vide → `coordonnees_incompletes` ; email **et** téléphone vides →
     `contact_manquant`.
   - Insère avec `origine = 'salon'`. Un conflit de Créneau reste le `23P01`
     (ADR-0001).
3. `creer_reservation` (publique) : inchangée, l'email reste obligatoire ;
   `origine` prend le défaut `site`.
4. `creer_reservation_depuis_carte` : `create or replace` pour accepter un email
   vide (au moins email ou téléphone, `contact_manquant`) et insérer
   `origine = 'salon'`.

**Tests d'intégration (avant le code)** : création sans email avec téléphone OK ;
sans email ni téléphone refusée ; email invalide refusé ; Prestation inactive
refusée ; Variante manquante ou inactive refusée ; jour passé refusé ; Créneau
déjà pris → `23P01` ; `anon` ne peut pas appeler la RPC ; `origine = 'salon'` ;
réservation publique → `origine = 'site'` et email toujours obligatoire ; carte
sans email OK ; reprise : une Réservation avec carte a `origine = 'salon'`.

---

## T2 — Emails et rappel (vague 2) · dépend de T1

**Fichiers** : `src/lib/notify/reservation-emails.ts`,
`src/app/api/cron/rappels/route.ts`, `src/lib/notify/reservation-emails.test.ts`
(nouveau si absent).

1. `ReservationPourEmail.email` devient `string | null`.
2. Un seul garde-fou dans la fonction d'envoi commune : pas d'email → on ne fait
   rien (log `console.info`), pour `envoyerConfirmation`, `envoyerReport`,
   `envoyerAnnulation` et `envoyerRappel`.
3. `envoyerNotificationPraticienne` : afficher « Sans email » au lieu de l'adresse
   (elle reste utilisée par le site public).
4. Cron : filtrer `.not("email", "is", null)` pour ne pas marquer `rappel_envoye`
   sur une Réservation qui n'a rien reçu.

**Tests** : chaque fonction n'appelle pas Resend quand `email` est `null` ; le cron
ignore les Réservations sans email.

---

## T3 — Affichage admin : sans email et origine (vague 2) · dépend de T1

**Fichiers** : `src/app/admin/(app)/reservations/ReservationsClient.tsx`,
`src/app/admin/(app)/aujourdhui/AujourdhuiList.tsx`, leurs tests,
`src/lib/data/reservations.ts` (retirer les `?? ""` provisoires de T0).

1. Réservation sans email : mention « Sans email » (même style que les mentions
   existantes, ex. carte cadeau) et lien `tel:` à la place du `mailto:`, dans la
   liste, le détail et « Aujourd'hui ».
2. Filtre « Origine » (Toutes / Site / Salon) dans la barre de filtres existante
   (commit `0ac8a7d`), sur le même modèle que le filtre « Carte cadeau ».
3. La recherche texte ignore un email `null` sans planter.

**Tests de composant** : mention et lien `tel:` affichés sans email ; filtre
Origine.

---

## T4 — Création depuis l'admin (vague 3) · TDD strict · dépend de T1, T2, T3

**Fichiers** : `src/lib/actions/reservations-admin.ts` (ajouts),
`src/lib/creneaux-admin.ts` (nouveau, voir 1),
`src/lib/actions/cartes-cadeaux-admin.ts` (utiliser le calcul extrait),
`src/app/admin/(app)/reservations/ReservationsClient.tsx`,
`src/app/admin/(app)/reservations/NouvelleReservation.tsx` (nouveau), tests.

**À faire** :
1. Extraire le calcul des Créneaux libres d'un jour, aujourd'hui dupliqué dans
   `listerCreneauxPourCarte` et `listerCreneauxPourReport` :
   `heuresLibres(supabase, jour, dureeMinutes)` dans `src/lib/creneaux-admin.ts`.
   Les deux fonctions existantes l'utilisent ; leurs tests restent verts.
2. Server Action `listerCreneauxPourNouvelleReservation(prestationId, varianteId,
   jour)` : praticienne connectée, jour valide et pas passé, durée du catalogue,
   puis `heuresLibres`.
3. Server Action `creerReservationAdmin(input: unknown)` : même forme que
   `creerReservationDepuisCarte` (validation, `getUser()` pour `p_praticienne_id`,
   une seconde tentative sur deadlock, `23P01` → `{ conflit: true }`, messages
   français par code d'erreur). Après création : `revalidatePath` de
   `/admin/reservations` et `/admin/aujourdhui`, puis `envoyerConfirmation`
   seulement (pas de notification praticienne, Q6).
4. UI : bouton « Nouvelle réservation » en tête de `/admin/reservations` → modale
   (`components/admin/Modal`) : Prestation (Catégories dans l'ordre choisi,
   actives seulement) → Variante si besoin → jour (à partir d'aujourd'hui) →
   Créneaux libres → nom (requis), email, téléphone (au moins un des deux, message
   clair) → « Créer ». Sur conflit : recharger les Créneaux en gardant la saisie,
   comme le parcours carte.

**Tests d'intégration (avant le code)** : création OK et email de confirmation
envoyé ; sans email : aucun envoi ; jamais de notification praticienne ; conflit
→ `{ conflit: true }` ; non connectée → refus. **Tests de composant** : la modale
enchaîne les étapes, bloque sans email ni téléphone, garde la saisie sur conflit.

---

## T5 — Carte cadeau alignée (vague 3) · dépend de T1, T2

**Fichiers** : `src/lib/actions/cartes-cadeaux-admin.ts`
(`creerReservationDepuisCarte`), `src/app/admin/(app)/cartes-cadeaux/` (le
formulaire de réservation), tests existants.

1. Email facultatif, au moins email ou téléphone (mêmes messages que T4).
2. Retirer `envoyerNotificationPraticienne` de `creerReservationDepuisCarte`.
3. Mettre à jour le commentaire et les tests existants qui attendaient la
   notification ou l'email obligatoire.

Conflit possible avec T4 sur `cartes-cadeaux-admin.ts` : T4 ne touche que
`listerCreneauxPourCarte`, T5 que `creerReservationDepuisCarte`. L'orchestrateur
fusionne T4 avant T5.

---

## T6 — E2E et vérification finale (vague 4)

**Fichiers** : `e2e/admin.spec.ts`, corrections mineures signalées.

1. E2E : connexion admin → « Nouvelle réservation » → Prestation à Variantes →
   jour → Créneau → nom + téléphone sans email → la Réservation apparaît avec
   « Sans email », origine Salon, et le Créneau n'est plus proposé sur le site
   public.
2. `npm run build` et `npm run semgrep` au vert.
3. Relecture avec le tableau « Décisions » : chaque Q a son code et son test.
   Liste des écarts dans le rapport.

## Hors plan

- Modifier les coordonnées d'une Réservation existante (Q12).
- Bouton « Nouvelle réservation » sur « Aujourd'hui » ou calendrier cliquable (Q1).
- Forcer un Créneau hors Disponibilité (Q3) : demanderait un ADR.
- Rappel SMS pour les clients sans email (ADR-0002).
