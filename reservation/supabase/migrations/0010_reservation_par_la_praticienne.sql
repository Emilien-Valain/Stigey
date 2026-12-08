-- Réservation créée par la praticienne depuis l'admin (ADR-0012) : l'email
-- devient facultatif côté salon (au moins un email ou un téléphone), et chaque
-- Réservation garde son Origine (`site` / `salon`) pour comparer les No-shows
-- (ADR-0002). Le site public garde l'email obligatoire (creer_reservation
-- inchangée, Origine `site` par défaut).

-- ================================================================== Schéma
-- Le check de format existant passe sur null : il reste en place.
alter table reservations alter column email drop not null;
alter table reservations
  add constraint reservations_email_ou_telephone
  check (email is not null or telephone is not null);

alter table reservations
  add column origine text not null default 'site'
  check (origine in ('site', 'salon'));

-- Une Réservation réglée par Carte cadeau a toujours été saisie par la praticienne.
update reservations set origine = 'salon' where carte_cadeau_id is not null;

-- ==================================================== creer_reservation_admin
-- Mêmes règles Prestation / Variante que creer_reservation (0005), prix et durée
-- du catalogue. SECURITY INVOKER : RLS et GRANT de la praticienne s'appliquent.
-- Un conflit de Créneau reste le 23P01 de la contrainte d'exclusion (ADR-0001).
create function creer_reservation_admin(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text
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

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, origine
  ) values (
    p_praticienne_id, p_prestation_id, p_variante_id, v_variante_nom, v_prix,
    btrim(p_nom), v_email, v_telephone,
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_duree),
    'confirmee', 'salon'
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

revoke execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text)
  from public, anon;
grant execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text)
  to authenticated, service_role;

-- ============================================= creer_reservation_depuis_carte
-- Alignée sur creer_reservation_admin : email facultatif (au moins un email ou
-- un téléphone), Origine `salon`. Le reste est inchangé depuis 0008.
create or replace function creer_reservation_depuis_carte(
  p_carte_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text
) returns reservations
language plpgsql
set search_path = public
as $$
declare
  v_carte cartes_cadeaux;
  v_variante_nom text;
  v_email text := nullif(btrim(p_email), '');
  v_telephone text := nullif(btrim(p_telephone), '');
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

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, carte_cadeau_id, origine
  ) values (
    p_praticienne_id, v_carte.prestation_id, v_carte.variante_id, v_variante_nom,
    v_carte.prix_centimes,
    btrim(p_nom), v_email, v_telephone,
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_carte.duree_minutes),
    'confirmee', p_carte_id, 'salon'
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;
