-- Questionnaire par Prestation (ADR-0014) : la praticienne pose des questions
-- non médicales (ADR-0005), chacune obligatoire ou non. Les réponses sont
-- figées sur la Réservation (libellé de la question + valeur) : modifier ou
-- retirer une question ne réécrit jamais une Réservation existante.

-- ================================================================== Questions
create table questions_prestations (
  id uuid primary key default gen_random_uuid(),
  prestation_id uuid not null references prestations (id),
  libelle text not null check (length(btrim(libelle)) between 1 and 200),
  type text not null check (type in ('texte', 'choix_unique', 'choix_multiple', 'oui_non')),
  -- Réponses possibles, seulement pour les questions à choix (2 à 20).
  choix text[] not null default '{}',
  obligatoire boolean not null default false,
  ordre int not null default 0,
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    case when type in ('choix_unique', 'choix_multiple')
      then cardinality(choix) between 2 and 20
      else cardinality(choix) = 0
    end
  )
);

create index questions_prestations_prestation_idx
  on questions_prestations (prestation_id, ordre);

create trigger questions_prestations_set_updated_at
  before update on questions_prestations
  for each row execute function set_updated_at();

alter table questions_prestations enable row level security;

create policy "questions_public_read" on questions_prestations
  for select to anon
  using (actif = true);

create policy "questions_praticienne_all" on questions_prestations
  for all to authenticated
  using (true)
  with check (true);

-- Pas de DELETE : une question retirée se désactive (comme une Variante).
grant select on questions_prestations to anon;
grant select, insert, update on questions_prestations to authenticated;

-- ============================================== Réponses figées (Réservation)
-- [{ "question": libellé, "type": type, "valeur": texte | booléen | [textes] }],
-- dans l'ordre des questions. Une question facultative sans réponse n'y est pas.
alter table reservations add column reponses jsonb not null default '[]'::jsonb
  check (jsonb_typeof(reponses) = 'array');

-- ============================================================ figer_reponses
-- Contrôle les réponses envoyées ({ id de question: valeur }) contre les
-- questions actives de la Prestation, et renvoie leur version figée.
-- p_imposer_obligatoires : vrai pour le site ; faux pour la praticienne
-- (salon, carte cadeau), pour qui le questionnaire reste facultatif.
create function figer_reponses(
  p_prestation_id uuid,
  p_reponses jsonb,
  p_imposer_obligatoires boolean
) returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_reponses jsonb := coalesce(p_reponses, '{}'::jsonb);
  v_question record;
  v_valeur jsonb;
  v_fige jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(v_reponses) <> 'object' then
    raise exception 'reponses_invalides';
  end if;

  -- Une réponse à une question inconnue, retirée ou d'une autre Prestation :
  -- le questionnaire a changé pendant la saisie.
  if exists (
    select 1 from jsonb_object_keys(v_reponses) as k
    where not exists (
      select 1 from questions_prestations q
      where q.id::text = k and q.prestation_id = p_prestation_id and q.actif
    )
  ) then
    raise exception 'reponses_invalides';
  end if;

  for v_question in
    select * from questions_prestations
    where prestation_id = p_prestation_id and actif
    order by ordre
  loop
    v_valeur := nullif(v_reponses -> v_question.id::text, 'null'::jsonb);

    if v_valeur is not null then
      case v_question.type
        when 'texte' then
          if jsonb_typeof(v_valeur) <> 'string' or length(v_valeur #>> '{}') > 200 then
            raise exception 'reponses_invalides';
          end if;
          v_valeur := nullif(to_jsonb(btrim(v_valeur #>> '{}')), '""'::jsonb);
        when 'oui_non' then
          if jsonb_typeof(v_valeur) <> 'boolean' then
            raise exception 'reponses_invalides';
          end if;
        when 'choix_unique' then
          if jsonb_typeof(v_valeur) <> 'string'
             or not ((v_valeur #>> '{}') = any (v_question.choix)) then
            raise exception 'reponses_invalides';
          end if;
        when 'choix_multiple' then
          -- Deux tests séparés : SQL n'évalue pas un OR dans l'ordre, et
          -- jsonb_array_elements échoue sur autre chose qu'un tableau.
          if jsonb_typeof(v_valeur) <> 'array' then
            raise exception 'reponses_invalides';
          end if;
          if exists (
               select 1 from jsonb_array_elements(v_valeur) as e
               where jsonb_typeof(e) <> 'string' or not ((e #>> '{}') = any (v_question.choix))
             )
             or (select count(distinct e) from jsonb_array_elements(v_valeur) as e)
                <> jsonb_array_length(v_valeur) then
            raise exception 'reponses_invalides';
          end if;
          if jsonb_array_length(v_valeur) = 0 then
            v_valeur := null;
          end if;
      end case;
    end if;

    if v_valeur is null then
      if v_question.obligatoire and p_imposer_obligatoires then
        raise exception 'reponse_obligatoire_manquante';
      end if;
      continue;
    end if;

    v_fige := v_fige || jsonb_build_array(jsonb_build_object(
      'question', v_question.libelle,
      'type', v_question.type,
      'valeur', v_valeur
    ));
  end loop;

  return v_fige;
end;
$$;

revoke execute on function figer_reponses(uuid, jsonb, boolean) from public, anon;
grant execute on function figer_reponses(uuid, jsonb, boolean) to authenticated, service_role;

-- ========================================================= creer_reservation
-- Même fonction qu'en 0011, avec les réponses (questions obligatoires
-- imposées). Nouvelle signature : l'ancienne est retirée pour ne laisser aucun
-- chemin public qui contournerait le questionnaire.
drop function creer_reservation(uuid, uuid, date, time, text, text, text, uuid);

create function creer_reservation(
  p_prestation_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_variante_id uuid default null,
  p_reponses jsonb default '{}'::jsonb
) returns reservations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_duree int;
  v_prix int;
  v_variante_nom text;
  v_a_des_variantes boolean;
  v_prix_du_jour record;
  v_reponses jsonb;
  v_reservation reservations;
begin
  select duree_minutes, prix_centimes into v_duree, v_prix
  from prestations
  where id = p_prestation_id and actif = true;

  if not found then
    raise exception 'prestation_introuvable';
  end if;

  select exists (
    select 1 from variantes_prestations
    where prestation_id = p_prestation_id and actif = true
  ) into v_a_des_variantes;

  if v_a_des_variantes then
    -- Choix obligatoire, et la Variante doit appartenir à cette Prestation.
    select duree_minutes, prix_centimes, nom into v_duree, v_prix, v_variante_nom
    from variantes_prestations
    where id = p_variante_id and prestation_id = p_prestation_id and actif = true;

    if not found then
      raise exception 'variante_invalide';
    end if;
  elsif p_variante_id is not null then
    raise exception 'variante_invalide';
  end if;

  if v_duree is null then
    raise exception 'prestation_introuvable';
  end if;

  if coalesce(trim(p_nom), '') = '' or coalesce(trim(p_email), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  v_reponses := figer_reponses(p_prestation_id, p_reponses, true);

  select * into v_prix_du_jour from prix_du_jour(v_prix, p_prestation_id);

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    prix_initial_centimes, promotion_id,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, reponses
  ) values (
    p_praticienne_id, p_prestation_id, p_variante_id, v_variante_nom, v_prix_du_jour.prix_centimes,
    v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    trim(p_nom), trim(p_email), p_telephone,
    p_jour, p_heure_debut, p_heure_debut + (v_duree || ' minutes')::interval, 'confirmee',
    v_reponses
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

grant execute on function creer_reservation(uuid, uuid, date, time, text, text, text, uuid, jsonb) to anon;

-- =================================================== creer_reservation_admin
-- Même fonction qu'en 0011, avec les réponses (facultatives pour la praticienne).
drop function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text);

create function creer_reservation_admin(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_reponses jsonb default '{}'::jsonb
) returns reservations
language plpgsql
set search_path = public
as $$
declare
  v_duree int;
  v_prix int;
  v_variante_nom text;
  v_a_des_variantes boolean;
  v_email text := nullif(btrim(p_email), '');
  v_telephone text := nullif(btrim(p_telephone), '');
  v_prix_du_jour record;
  v_reponses jsonb;
  v_reservation reservations;
begin
  select duree_minutes, prix_centimes into v_duree, v_prix
  from prestations
  where id = p_prestation_id and actif = true;

  if not found then
    raise exception 'prestation_introuvable';
  end if;

  select exists (
    select 1 from variantes_prestations
    where prestation_id = p_prestation_id and actif = true
  ) into v_a_des_variantes;

  if v_a_des_variantes then
    select duree_minutes, prix_centimes, nom into v_duree, v_prix, v_variante_nom
    from variantes_prestations
    where id = p_variante_id and prestation_id = p_prestation_id and actif = true;

    if not found then
      raise exception 'variante_invalide';
    end if;
  elsif p_variante_id is not null then
    raise exception 'variante_invalide';
  end if;

  if v_duree is null then
    raise exception 'prestation_introuvable';
  end if;

  if p_jour < (now() at time zone 'Europe/Paris')::date then
    raise exception 'jour_passe';
  end if;

  if coalesce(btrim(p_nom), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  if v_email is null and v_telephone is null then
    raise exception 'contact_manquant';
  end if;

  v_reponses := figer_reponses(p_prestation_id, p_reponses, false);

  select * into v_prix_du_jour from prix_du_jour(v_prix, p_prestation_id);

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    prix_initial_centimes, promotion_id,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, origine, reponses
  ) values (
    p_praticienne_id, p_prestation_id, p_variante_id, v_variante_nom, v_prix_du_jour.prix_centimes,
    v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    btrim(p_nom), v_email, v_telephone,
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_duree),
    'confirmee', 'salon', v_reponses
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

revoke execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text, jsonb)
  from public, anon;
grant execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text, jsonb)
  to authenticated, service_role;

-- ============================================= creer_reservation_depuis_carte
-- Même fonction qu'en 0010, avec les réponses (facultatives pour la praticienne).
drop function creer_reservation_depuis_carte(uuid, uuid, date, time, text, text, text);

create function creer_reservation_depuis_carte(
  p_carte_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_reponses jsonb default '{}'::jsonb
) returns reservations
language plpgsql
set search_path = public
as $$
declare
  v_carte cartes_cadeaux;
  v_variante_nom text;
  v_email text := nullif(btrim(p_email), '');
  v_telephone text := nullif(btrim(p_telephone), '');
  v_reponses jsonb;
  v_reservation reservations;
begin
  select * into v_carte from cartes_cadeaux where id = p_carte_id for update;
  if not found then
    raise exception 'carte_introuvable';
  end if;

  if v_carte.remboursee
     or v_carte.valable_jusqu_au < (now() at time zone 'Europe/Paris')::date
     or exists (
       select 1 from reservations
       where carte_cadeau_id = p_carte_id and statut <> 'annulee'
     ) then
    raise exception 'carte_indisponible';
  end if;

  if p_jour > v_carte.valable_jusqu_au then
    raise exception 'carte_expiree_a_cette_date';
  end if;

  if coalesce(btrim(p_nom), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  if v_email is null and v_telephone is null then
    raise exception 'contact_manquant';
  end if;

  if v_carte.variante_id is not null then
    select nom into v_variante_nom from variantes_prestations where id = v_carte.variante_id;
  end if;

  v_reponses := figer_reponses(v_carte.prestation_id, p_reponses, false);

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, carte_cadeau_id, origine,
    reponses
  ) values (
    p_praticienne_id, v_carte.prestation_id, v_carte.variante_id, v_variante_nom,
    v_carte.prix_centimes,
    btrim(p_nom), v_email, v_telephone,
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_carte.duree_minutes),
    'confirmee', p_carte_id, 'salon', v_reponses
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

revoke execute on function creer_reservation_depuis_carte(uuid, uuid, date, time, text, text, text, jsonb)
  from public, anon;
grant execute on function creer_reservation_depuis_carte(uuid, uuid, date, time, text, text, text, jsonb)
  to authenticated, service_role;

-- ======================================================== enregistrer_prestation
-- Même fonction qu'en 0006, avec les questions. `p_questions` est la liste
-- complète, dans l'ordre voulu ([{id?, libelle, type, choix, obligatoire}]) ;
-- les questions absentes sont désactivées. Null : questions inchangées.
drop function enregistrer_prestation(uuid, jsonb, jsonb);

create function enregistrer_prestation(
  p_id uuid,
  p_donnees jsonb,
  p_variantes jsonb default '[]'::jsonb,
  p_questions jsonb default null
) returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_nb int := coalesce(jsonb_array_length(p_variantes), 0);
  v_duree int := case when v_nb = 0 then (p_donnees ->> 'duree_minutes')::int end;
  v_prix int := case when v_nb = 0 then (p_donnees ->> 'prix_centimes')::int end;
  v_offrable boolean := coalesce((p_donnees ->> 'offrable')::boolean, true);
  v_variante record;
  v_question record;
  v_choix text[];
begin
  if v_nb = 1 then
    raise exception 'variantes_insuffisantes';
  end if;
  if v_nb = 0 and (v_duree is null or v_prix is null) then
    raise exception 'duree_prix_requis';
  end if;

  if v_id is null then
    insert into prestations (
      nom, categorie_id, duree_minutes, prix_centimes, accroche, description,
      cible, mise_en_avant, image_url, offrable
    ) values (
      p_donnees ->> 'nom', (p_donnees ->> 'categorie_id')::uuid, v_duree, v_prix,
      p_donnees ->> 'accroche', p_donnees ->> 'description', p_donnees ->> 'cible',
      (p_donnees ->> 'mise_en_avant')::boolean, p_donnees ->> 'image_url', v_offrable
    ) returning id into v_id;
  else
    update prestations set
      nom = p_donnees ->> 'nom',
      categorie_id = (p_donnees ->> 'categorie_id')::uuid,
      duree_minutes = v_duree,
      prix_centimes = v_prix,
      accroche = p_donnees ->> 'accroche',
      description = p_donnees ->> 'description',
      cible = p_donnees ->> 'cible',
      mise_en_avant = (p_donnees ->> 'mise_en_avant')::boolean,
      image_url = p_donnees ->> 'image_url',
      offrable = v_offrable
    where id = v_id;
    if not found then
      raise exception 'prestation_introuvable';
    end if;
  end if;

  -- Variantes retirées de la liste : désactivées, jamais supprimées.
  update variantes_prestations set actif = false
  where prestation_id = v_id
    and actif
    and id not in (
      select (e ->> 'id')::uuid
      from jsonb_array_elements(p_variantes) as e
      where e ->> 'id' is not null
    );

  for v_variante in
    select e as donnees, o as position
    from jsonb_array_elements(p_variantes) with ordinality as t (e, o)
  loop
    if v_variante.donnees ->> 'id' is null then
      insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes, ordre)
      values (
        v_id,
        v_variante.donnees ->> 'nom',
        (v_variante.donnees ->> 'duree_minutes')::int,
        (v_variante.donnees ->> 'prix_centimes')::int,
        v_variante.position
      );
    else
      update variantes_prestations set
        nom = v_variante.donnees ->> 'nom',
        duree_minutes = (v_variante.donnees ->> 'duree_minutes')::int,
        prix_centimes = (v_variante.donnees ->> 'prix_centimes')::int,
        ordre = v_variante.position,
        actif = true
      where id = (v_variante.donnees ->> 'id')::uuid and prestation_id = v_id;
      if not found then
        raise exception 'variante_introuvable';
      end if;
    end if;
  end loop;

  if p_questions is null then
    return v_id;
  end if;

  -- Questions retirées de la liste : désactivées (les réponses déjà données
  -- sont figées sur les Réservations).
  update questions_prestations set actif = false
  where prestation_id = v_id
    and actif
    and id not in (
      select (e ->> 'id')::uuid
      from jsonb_array_elements(p_questions) as e
      where e ->> 'id' is not null
    );

  for v_question in
    select e as donnees, o as position
    from jsonb_array_elements(p_questions) with ordinality as t (e, o)
  loop
    v_choix := array(select jsonb_array_elements_text(coalesce(v_question.donnees -> 'choix', '[]'::jsonb)));
    if v_question.donnees ->> 'id' is null then
      insert into questions_prestations (prestation_id, libelle, type, choix, obligatoire, ordre)
      values (
        v_id,
        v_question.donnees ->> 'libelle',
        v_question.donnees ->> 'type',
        v_choix,
        coalesce((v_question.donnees ->> 'obligatoire')::boolean, false),
        v_question.position
      );
    else
      update questions_prestations set
        libelle = v_question.donnees ->> 'libelle',
        type = v_question.donnees ->> 'type',
        choix = v_choix,
        obligatoire = coalesce((v_question.donnees ->> 'obligatoire')::boolean, false),
        ordre = v_question.position,
        actif = true
      where id = (v_question.donnees ->> 'id')::uuid and prestation_id = v_id;
      if not found then
        raise exception 'question_introuvable';
      end if;
    end if;
  end loop;

  return v_id;
end;
$$;

revoke execute on function enregistrer_prestation(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function enregistrer_prestation(uuid, jsonb, jsonb, jsonb) to authenticated;
