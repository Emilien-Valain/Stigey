-- Données de développement local (chargées par `supabase db reset` / `supabase start`).
-- Ne PAS rejouer tel quel sur un projet Supabase hébergé : le compte praticienne
-- y est créé via le dashboard Supabase (Authentication > Users), pas par ce
-- script. Mot de passe ci-dessous volontairement faible et public : à changer
-- avant toute mise en service réelle.

-- ============================================================ Compte praticienne
-- uuid fixe pour rester stable d'un `db reset` à l'autre.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
) values (
  '00000000-0000-0000-0000-000000000000',
  '11111111-1111-4111-8111-111111111111',
  'authenticated',
  'authenticated',
  'praticienne@stigey.fr',
  crypt('stigey-dev-2026', gen_salt('bf')),
  now(), now(),
  '{"provider":"email","providers":["email"]}',
  '{"full_name":"Sonia Bah"}',
  now(), now(),
  '', '', '', ''
);

insert into auth.identities (
  id, user_id, identity_data, provider, provider_id,
  last_sign_in_at, created_at, updated_at
) values (
  gen_random_uuid(),
  '11111111-1111-4111-8111-111111111111',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"praticienne@stigey.fr"}',
  'email',
  '11111111-1111-4111-8111-111111111111',
  now(), now(), now()
);

-- ================================================================= Catégories
insert into categories_prestations (id, nom, ordre) values
  ('00000000-0000-4000-8000-0000000000c1', 'Nos soins', 1);

-- ================================================================= Prestations
insert into prestations (id, nom, duree_minutes, prix_centimes, accroche, description, description_mobile, cible, categorie_id, mise_en_avant, image_url, ordre) values
  ('00000000-0000-4000-8000-000000000001', 'Diagnostic du cuir chevelu', 60, 4000,
   'Pour comprendre votre cuir chevelu et votre texture avant tout soin.',
   'Un temps d''échange, une observation attentive du cuir chevelu et de la fibre, puis les axes de travail et la routine à mettre en place. Le diagnostic est déduit du prix de votre premier soin.',
   'Un temps d''échange, une observation attentive du cuir chevelu et de la fibre, puis les axes de travail et la routine à mettre en place.',
   'un premier rendez-vous, ou une problématique qu''on n''a jamais vraiment élucidée.',
   '00000000-0000-4000-8000-0000000000c1', false, '/images/soin-serum-cuir-chevelu.jpg', 1),
  ('00000000-0000-4000-8000-000000000002', 'Head spa signature', 75, 7500,
   'L''expérience complète : détente profonde et rééquilibrage, des cervicales au cuir chevelu.',
   'Le rituel complet : nettoyage en profondeur, massage du cuir chevelu, des cervicales et des épaules, soin adapté à votre texture et séchage doux. On ne regarde pas l''heure.',
   'Le rituel complet : nettoyage en profondeur, massage du cuir chevelu, des cervicales et des épaules, soin adapté et séchage doux.',
   'envie de relâcher vraiment, tout en faisant du bien à son cuir chevelu.',
   '00000000-0000-4000-8000-0000000000c1', true, '/images/head-spa-bac.jpg', 2),
  ('00000000-0000-4000-8000-000000000003', 'Soin apaisant — cuir sensible', 45, 6000,
   'Pour les cuirs chevelus réactifs, irrités ou sujets aux démangeaisons.',
   'Gestes très doux, formules sans parfum et températures maîtrisées pour calmer les inconforts et laisser le cuir chevelu respirer.',
   null,
   'cuirs chevelus réactifs, tiraillements, démangeaisons.',
   '00000000-0000-4000-8000-0000000000c1', false, '/images/fleur-eau.jpg', 3),
  ('00000000-0000-4000-8000-000000000004', 'Soin profond cheveux texturés', 90, 8500,
   'Hydratation et nutrition pour boucles, crépus et locks.',
   'Hydratation intense, nutrition et démêlage patient : un soin pensé pour les boucles, les cheveux crépus et les locks.',
   null,
   'cheveux secs, poreux, en transition ou en protection.',
   '00000000-0000-4000-8000-0000000000c1', false, '/images/cheveux-textures.jpg', 4);

-- ================================================ Disponibilités récurrentes
-- Horaires réels affichés sur /contact : mar-ven 10h-19h, sam 9h-17h, dim+lun fermé.
insert into disponibilites_recurrentes (jour_semaine, ouvert, heure_debut, heure_fin) values
  (0, false, '09:00', '18:00'), -- dimanche
  (1, false, '09:00', '18:00'), -- lundi
  (2, true,  '10:00', '19:00'), -- mardi
  (3, true,  '10:00', '19:00'), -- mercredi
  (4, true,  '10:00', '19:00'), -- jeudi
  (5, true,  '10:00', '19:00'), -- vendredi
  (6, true,  '09:00', '17:00'); -- samedi

-- ========================================================================= Réglages
insert into reglages (id, battement_minutes) values (1, 0);

-- =============================================================== Réservations démo
insert into reservations (praticienne_id, prestation_id, nom, email, telephone, jour, heure_debut, heure_fin, statut) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000002', 'Aïssatou Diallo', 'aissatou.diallo@mail.fr', '06 42 18 77 03', current_date, '09:00', '10:15', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000003', 'Clara Meunier', 'clara.meunier@mail.fr', '07 88 24 51 66', current_date, '10:45', '11:30', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', 'Fatou Camara', 'fatou.camara@mail.fr', '06 15 39 02 48', current_date, '12:00', '13:00', 'honoree'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000004', 'Léa Bonnard', 'lea.bonnard@mail.fr', '06 71 55 12 90', current_date, '14:30', '16:00', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000002', 'Nadia Ben Salem', 'nadia.bensalem@mail.fr', '07 61 04 83 22', current_date, '16:30', '17:45', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', 'Salimata Traoré', 'salimata.traore@mail.fr', '06 42 18 77 03', current_date + 1, '09:30', '10:30', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000002', 'Élodie Rieu', 'elodie.rieu@mail.fr', '07 88 24 51 66', current_date + 1, '11:00', '12:15', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000004', 'Awa Sylla', 'awa.sylla@mail.fr', '06 15 39 02 48', current_date + 2, '14:00', '15:30', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000003', 'Marion Delaunay', 'm.delaunay@mail.fr', '06 71 55 12 90', current_date + 2, '16:00', '16:45', 'annulee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000002', 'Kadiatou Bah', 'kadiatou.bah@mail.fr', '07 61 04 83 22', current_date + 6, '09:00', '10:15', 'confirmee'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', 'Inès Fabre', 'ines.fabre@mail.fr', '06 22 47 19 05', current_date - 5, '09:00', '10:00', 'honoree'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000002', 'Sophie Marchand', 's.marchand@mail.fr', '07 09 63 40 71', current_date - 5, '11:00', '12:15', 'no_show'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000004', 'Rokia Konaté', 'rokia.konate@mail.fr', '06 84 12 55 37', current_date - 8, '15:00', '16:30', 'honoree');

-- Saisies par la praticienne (ADR-0012) : une cliente au téléphone sans email,
-- une autre avec.
insert into reservations (praticienne_id, prestation_id, nom, email, telephone, jour, heure_debut, heure_fin, statut, origine) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000003', 'Mariam Coulibaly', null, '06 33 81 29 54', current_date + 1, '14:00', '14:45', 'confirmee', 'salon'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', 'Julie Perrin', 'julie.perrin@mail.fr', '07 45 66 12 08', current_date + 6, '14:00', '15:00', 'confirmee', 'salon');

-- ============================================================= Indisponibilité démo
insert into indisponibilites (date_debut, date_fin, heure_debut, heure_fin) values
  (current_date + 10, current_date + 10, null, null);

-- ================================================================ Cartes cadeaux démo
-- Numéros fixes (alphabet sans 0/O ni 1/I/L) ; l'état est calculé par la vue
-- cartes_cadeaux_etat : une valide achetée en ligne, une valide vendue au salon,
-- une utilisée (Réservation liée), une expirée.
insert into cartes_cadeaux (id, numero, prestation_id, soin_nom, duree_minutes, prix_centimes, acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par, valable_jusqu_au, origine, stripe_checkout_session_id, created_at) values
  ('00000000-0000-4000-8000-0000000000a1', 'STG-7K4P', '00000000-0000-4000-8000-000000000002', 'Head spa signature', 75, 7500,
   'Mariam Koné', 'mariam.kone@mail.fr', '06 33 21 45 08', 'Aminata Koné', 'Mariam', current_date + 150, 'en_ligne', 'cs_test_demo_1', now() - interval '30 days'),
  ('00000000-0000-4000-8000-0000000000a2', 'STG-M3QX', '00000000-0000-4000-8000-000000000003', 'Soin apaisant — cuir sensible', 45, 6000,
   'Julien Petit', null, null, 'Camille Petit', 'Julien et les enfants', current_date + 170, 'salon', null, now() - interval '10 days'),
  ('00000000-0000-4000-8000-0000000000a3', 'STG-R8HD', '00000000-0000-4000-8000-000000000001', 'Diagnostic du cuir chevelu', 60, 4000,
   'Hélène Garnier', 'helene.garnier@mail.fr', null, 'Sarah Garnier', 'Maman', current_date + 90, 'en_ligne', 'cs_test_demo_3', now() - interval '90 days'),
  ('00000000-0000-4000-8000-0000000000a4', 'STG-W2ZB', '00000000-0000-4000-8000-000000000004', 'Soin profond cheveux texturés', 90, 8500,
   'Thomas Roux', 'thomas.roux@mail.fr', null, 'Inès Roux', 'Thomas', current_date - 5, 'en_ligne', 'cs_test_demo_4', now() - interval '6 months 5 days');

-- Réservation réglée par la carte STG-R8HD (qui passe donc à « utilisée »).
insert into reservations (praticienne_id, prestation_id, nom, email, telephone, jour, heure_debut, heure_fin, statut, prix_centimes, carte_cadeau_id, origine) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-000000000001', 'Sarah Garnier', 'sarah.garnier@mail.fr', '06 58 20 14 77', current_date + 3, '10:00', '11:00', 'confirmee', 4000, '00000000-0000-4000-8000-0000000000a3', 'salon');
