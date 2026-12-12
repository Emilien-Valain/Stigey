-- Ouverture du calendrier : la praticienne choisit jusqu'où les clientes
-- peuvent réserver en ligne, en mois. La limite est la fin du mois
-- (mois en cours + N) : le 12 décembre avec 3 mois -> 31 mars.
-- Ne s'applique qu'à creer_reservation (site) : depuis l'admin, pas de limite,
-- et les Réservations déjà prises au-delà restent valides.

alter table reglages
  add column ouverture_mois int not null default 3
  check (ouverture_mois in (1, 2, 3, 6, 12));

create function fin_ouverture_calendrier() returns date
language sql
stable
security definer
set search_path = public
as $$
  select (
    date_trunc('month', (now() at time zone 'Europe/Paris')::date)
    + make_interval(months => ouverture_mois + 1)
    - interval '1 day'
  )::date
  from reglages where id = 1;
$$;

grant execute on function fin_ouverture_calendrier() to anon, authenticated;

create or replace function creer_reservation(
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
  if p_jour > fin_ouverture_calendrier() then
    raise exception 'hors_calendrier';
  end if;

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
