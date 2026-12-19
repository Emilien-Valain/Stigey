-- Code promo : une Promotion peut porter un code facultatif. Avec un code, elle
-- n'est pas affichée sur le site et ne s'applique que si on le saisit. Plafond
-- total facultatif, une fois par client par défaut (même email ou même
-- téléphone). Pas de cumul : le meilleur pourcentage entre le code et la
-- Promotion automatique s'applique. Voir reservation/docs/adr/0016-codes-promo.md.

-- ================================================================ Colonnes
alter table promotions
  add column code text check (code ~ '^[A-Za-z0-9_-]{3,30}$'),
  -- Nul : illimité.
  add column plafond int check (plafond >= 1),
  add column une_fois_par_client boolean not null default true;

-- Insensible à la casse, unique parmi toutes les Promotions, expirées comprises.
create unique index promotions_code_idx on promotions (lower(code)) where code is not null;

-- anon ne voit jamais une Promotion à code (ni par la table, ni par
-- prix_du_jour, ni par promotions_en_cours).
drop policy "promotions_public_read_en_cours" on promotions;
create policy "promotions_public_read_en_cours" on promotions
  for select to anon
  using (code is null and (now() at time zone 'Europe/Paris')::date between debut and fin);
-- prix_du_jour (SECURITY INVOKER) filtre sur code : anon doit pouvoir lire la
-- colonne, toujours nulle sur les lignes que la politique lui montre.
grant select (code) on promotions to anon;

-- ======================================================= Pas de chevauchement
-- Seulement entre Promotions automatiques : deux codes (deux influenceuses)
-- peuvent viser le même soin, et un code peut chevaucher une Promotion
-- automatique (le meilleur pourcentage gagne).
create or replace function verifier_chevauchement_promotion(p_promotion_id uuid) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conflit record;
begin
  perform pg_advisory_xact_lock(hashtext('promotions_chevauchement'));

  select pr.nom as soin, autre.nom as promotion into v_conflit
  from promotions moi
  join promotions_prestations lien on lien.promotion_id = moi.id
  join promotions_prestations autre_lien
    on autre_lien.prestation_id = lien.prestation_id
   and autre_lien.promotion_id <> moi.id
  join promotions autre
    on autre.id = autre_lien.promotion_id
   and autre.code is null
   and autre.debut <= moi.fin and moi.debut <= autre.fin
  join prestations pr on pr.id = lien.prestation_id
  where moi.id = p_promotion_id
    and moi.code is null
  order by autre.debut, pr.nom
  limit 1;

  if found then
    raise exception 'promotion_chevauchement'
      using detail = jsonb_build_object('soin', v_conflit.soin, 'promotion', v_conflit.promotion)::text;
  end if;
end;
$$;

-- Retirer le code d'une Promotion la rend automatique : on revérifie.
drop trigger promotions_chevauchement on promotions;
create trigger promotions_chevauchement
  after update of debut, fin, code on promotions
  for each row execute function promotions_chevauchement();

-- ================================================================ Prix du jour
-- Même règle qu'en 0011, Promotions automatiques seulement : appelée par la
-- praticienne (qui voit tout), elle ne doit pas appliquer un code non saisi.
create or replace function prix_du_jour(
  p_prix_centimes int,
  p_prestation_id uuid,
  p_jour date default (now() at time zone 'Europe/Paris')::date,
  out prix_centimes int,
  out prix_initial_centimes int,
  out promotion_id uuid
)
language sql
stable
set search_path = public
as $$
  select
    coalesce((p_prix_centimes * (100 - p.pourcentage)) / 10000 * 100, p_prix_centimes),
    case when p.id is not null then p_prix_centimes end,
    p.id
  from (select 1) as un
  left join lateral (
    select pr.id, pr.pourcentage
    from promotions pr
    join promotions_prestations lien on lien.promotion_id = pr.id
    where lien.prestation_id = p_prestation_id
      and pr.code is null
      and p_jour between pr.debut and pr.fin
    limit 1
  ) p on true;
$$;

create or replace function promotions_en_cours()
returns table (
  prestation_id uuid,
  promotion_id uuid,
  pourcentage int,
  fin date,
  nom text
)
language sql
stable
security definer
set search_path = public
as $$
  select lien.prestation_id, p.id, p.pourcentage, p.fin,
         case when p.nom_public then p.nom end
  from promotions p
  join promotions_prestations lien on lien.promotion_id = p.id
  join prestations pr on pr.id = lien.prestation_id and pr.actif
  where p.code is null
    and (now() at time zone 'Europe/Paris')::date between p.debut and p.fin;
$$;

-- ================================================================ Utilisations
-- Une Réservation non annulée ou une Carte cadeau non remboursée qui porte la
-- Promotion. Une Annulation rend l'utilisation, un No-show la consomme.
create function utilisations_promotion(p_promotion_id uuid) returns int
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*) from reservations where promotion_id = p_promotion_id and statut <> 'annulee')::int
    + (select count(*) from cartes_cadeaux where promotion_id = p_promotion_id and not remboursee)::int;
$$;

revoke execute on function utilisations_promotion(uuid) from public, anon;
grant execute on function utilisations_promotion(uuid) to authenticated, service_role;

-- Téléphone comparable : chiffres seulement, 9 derniers (« 06 12… » et
-- « +33 6 12… » se valent).
create function telephone_comparable(p_telephone text) returns text
language sql
immutable
as $$
  select nullif(right(regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), 9), '');
$$;

-- ================================================================ prix_avec_code
-- Le prix d'un soin aujourd'hui, code saisi ou non. Sans code : prix_du_jour.
-- Avec un code : son pourcentage s'il est valable, sinon la raison du refus
-- (refus) et le prix sans code. Si la Promotion automatique est meilleure,
-- elle s'applique et refus = 'offre_en_cours_meilleure' (pas bloquant).
-- p_forcer (« Appliquer quand même ») n'est écouté que pour la praticienne et
-- passe outre tout sauf un code inconnu. Le contrôle « une fois par client »
-- n'a lieu que si on donne un email ou un téléphone.
-- SECURITY DEFINER : anon ne lit pas les Promotions à code.
create function prix_avec_code(
  p_prix_centimes int,
  p_prestation_id uuid,
  p_code text,
  p_email text default null,
  p_telephone text default null,
  p_forcer boolean default false,
  out prix_centimes int,
  out prix_initial_centimes int,
  out promotion_id uuid,
  out pourcentage int,
  out code text,
  out refus text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_jour date := (now() at time zone 'Europe/Paris')::date;
  v_auto record;
  v_promo promotions;
  -- Rôle de la session (SET ROLE de PostgREST), pas celui du propriétaire.
  v_forcer boolean := p_forcer and current_setting('role', true) is distinct from 'anon';
  v_email text := lower(nullif(btrim(p_email), ''));
  v_telephone text := telephone_comparable(p_telephone);
  v_prix_code int;
begin
  select * into v_auto from prix_du_jour(p_prix_centimes, p_prestation_id, v_jour);
  prix_centimes := v_auto.prix_centimes;
  prix_initial_centimes := v_auto.prix_initial_centimes;
  promotion_id := v_auto.promotion_id;
  select p.pourcentage into pourcentage from promotions p where p.id = v_auto.promotion_id;

  if coalesce(btrim(p_code), '') = '' then
    return;
  end if;

  select * into v_promo from promotions p
  where p.code is not null and lower(p.code) = lower(btrim(p_code));

  if not found then
    refus := 'code_inconnu';
    return;
  end if;

  if not v_forcer then
    if not exists (
      select 1 from promotions_prestations l
      where l.promotion_id = v_promo.id and l.prestation_id = p_prestation_id
    ) then
      refus := 'code_hors_soin';
    elsif v_jour < v_promo.debut then
      refus := 'code_pas_commence';
    elsif v_jour > v_promo.fin then
      refus := 'code_expire';
    elsif v_promo.plafond is not null and utilisations_promotion(v_promo.id) >= v_promo.plafond then
      refus := 'code_epuise';
    elsif v_promo.une_fois_par_client and (v_email is not null or v_telephone is not null) and (
      exists (
        select 1 from reservations r
        where r.promotion_id = v_promo.id and r.statut <> 'annulee'
          and (lower(r.email) = v_email or telephone_comparable(r.telephone) = v_telephone)
      ) or exists (
        select 1 from cartes_cadeaux c
        where c.promotion_id = v_promo.id and not c.remboursee
          and (lower(c.acheteur_email) = v_email or telephone_comparable(c.acheteur_telephone) = v_telephone)
      )
    ) then
      refus := 'code_deja_utilise';
    end if;
    if refus is not null then
      return;
    end if;
  end if;

  v_prix_code := (p_prix_centimes * (100 - v_promo.pourcentage)) / 10000 * 100;
  if v_prix_code >= prix_centimes then
    refus := 'offre_en_cours_meilleure';
    return;
  end if;

  prix_centimes := v_prix_code;
  prix_initial_centimes := p_prix_centimes;
  promotion_id := v_promo.id;
  pourcentage := v_promo.pourcentage;
  code := v_promo.code;
end;
$$;

revoke execute on function prix_avec_code(int, uuid, text, text, text, boolean) from public;
grant execute on function prix_avec_code(int, uuid, text, text, text, boolean)
  to anon, authenticated, service_role;

-- Pour les RPC de création : verrouille la Promotion du code (deux créations
-- simultanées ne dépassent pas le plafond), calcule le prix, et lève
-- code_promo_refuse (détail = la raison) si le code ne passe pas.
create function prix_avec_code_verrouille(
  p_prix_centimes int,
  p_prestation_id uuid,
  p_code text,
  p_email text,
  p_telephone text,
  p_forcer boolean
) returns record
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prix record;
begin
  if coalesce(btrim(p_code), '') <> '' then
    perform 1 from promotions p
    where p.code is not null and lower(p.code) = lower(btrim(p_code))
    for update;
  end if;

  select * into v_prix
  from prix_avec_code(p_prix_centimes, p_prestation_id, p_code, p_email, p_telephone, p_forcer);

  if v_prix.refus is not null and v_prix.refus <> 'offre_en_cours_meilleure' then
    raise exception 'code_promo_refuse' using detail = v_prix.refus;
  end if;
  return v_prix;
end;
$$;

-- anon n'y passe que par creer_reservation (SECURITY DEFINER, sans p_forcer).
revoke execute on function prix_avec_code_verrouille(int, uuid, text, text, text, boolean)
  from public, anon;
grant execute on function prix_avec_code_verrouille(int, uuid, text, text, text, boolean)
  to authenticated, service_role;

-- ====================================================== enregistrer_promotion
-- Même fonction qu'en 0011, avec code, plafond et une_fois_par_client.
--   { ..., code?, plafond?, une_fois_par_client? }
-- Le code se modifie tant que personne ne l'a utilisé.
create or replace function enregistrer_promotion(p_donnees jsonb) returns promotions
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := nullif(p_donnees ->> 'id', '')::uuid;
  v_nom text := btrim(coalesce(p_donnees ->> 'nom', ''));
  v_pourcentage int := (p_donnees ->> 'pourcentage')::int;
  v_debut date := nullif(p_donnees ->> 'debut', '')::date;
  v_fin date := nullif(p_donnees ->> 'fin', '')::date;
  v_code text := upper(nullif(btrim(coalesce(p_donnees ->> 'code', '')), ''));
  v_plafond int := nullif(p_donnees ->> 'plafond', '')::int;
  v_une_fois boolean := coalesce((p_donnees ->> 'une_fois_par_client')::boolean, true);
  v_prestation_ids uuid[];
  v_ancien_code text;
  v_promotion promotions;
begin
  select coalesce(array_agg(distinct x::uuid), '{}')
  into v_prestation_ids
  from jsonb_array_elements_text(coalesce(p_donnees -> 'prestation_ids', '[]'::jsonb)) as x;

  if length(v_nom) not between 1 and 80 then
    raise exception 'promotion_nom_invalide';
  end if;
  if v_pourcentage is null or v_pourcentage not between 1 and 90 then
    raise exception 'promotion_pourcentage_invalide';
  end if;
  if v_debut is null or v_fin is null or v_debut > v_fin then
    raise exception 'promotion_dates_invalides';
  end if;
  if cardinality(v_prestation_ids) = 0 then
    raise exception 'promotion_sans_prestation';
  end if;
  if v_code is not null and v_code !~ '^[A-Z0-9_-]{3,30}$' then
    raise exception 'code_promo_invalide';
  end if;
  if v_plafond is not null and v_plafond < 1 then
    raise exception 'plafond_invalide';
  end if;
  if v_code is not null and exists (
    select 1 from promotions
    where code is not null and lower(code) = lower(v_code) and id is distinct from v_id
  ) then
    raise exception 'code_promo_deja_pris';
  end if;
  if exists (
    select 1 from unnest(v_prestation_ids) as i(id)
    where not exists (select 1 from prestations where prestations.id = i.id)
  ) then
    raise exception 'prestation_introuvable';
  end if;

  if v_id is null then
    insert into promotions (nom, nom_public, pourcentage, debut, fin, code, plafond, une_fois_par_client)
    values (v_nom, coalesce((p_donnees ->> 'nom_public')::boolean, false),
            v_pourcentage, v_debut, v_fin, v_code, v_plafond, v_une_fois)
    returning * into v_promotion;
  else
    select code into v_ancien_code from promotions where id = v_id for update;
    if not found then
      raise exception 'promotion_introuvable';
    end if;
    if v_ancien_code is distinct from v_code
       and (exists (select 1 from reservations where promotion_id = v_id)
            or exists (select 1 from cartes_cadeaux where promotion_id = v_id)
            or exists (select 1 from commandes_cartes where promotion_id = v_id)) then
      raise exception 'code_promo_verrouille';
    end if;

    -- Liaisons retirées avant de changer les dates : un soin qui quitte la
    -- promotion ne doit pas provoquer un faux chevauchement.
    delete from promotions_prestations where promotion_id = v_id;

    update promotions set
      nom = v_nom,
      nom_public = coalesce((p_donnees ->> 'nom_public')::boolean, false),
      pourcentage = v_pourcentage,
      debut = v_debut,
      fin = v_fin,
      code = v_code,
      plafond = v_plafond,
      une_fois_par_client = v_une_fois
    where id = v_id
    returning * into v_promotion;
  end if;

  insert into promotions_prestations (promotion_id, prestation_id)
  select v_promotion.id, unnest(v_prestation_ids);

  return v_promotion;
end;
$$;


-- ========================================================= creer_reservation
-- Même fonction qu'en 0014, avec un code promo facultatif.
drop function creer_reservation(uuid, uuid, date, time, text, text, text, uuid, jsonb);

create function creer_reservation(
  p_prestation_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_variante_id uuid default null,
  p_reponses jsonb default '{}'::jsonb,
  p_code text default null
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

  select * into v_prix_du_jour
  from prix_avec_code_verrouille(v_prix, p_prestation_id, p_code, p_email, p_telephone, false)
    as (prix_centimes int, prix_initial_centimes int, promotion_id uuid,
        pourcentage int, code text, refus text);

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

grant execute on function creer_reservation(uuid, uuid, date, time, text, text, text, uuid, jsonb, text) to anon;

-- =================================================== creer_reservation_admin
-- Même fonction qu'en 0013, avec un code promo facultatif et « Appliquer
-- quand même » (p_forcer).
drop function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text, jsonb);

create function creer_reservation_admin(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_reponses jsonb default '{}'::jsonb,
  p_code text default null,
  p_forcer boolean default false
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

  select * into v_prix_du_jour
  from prix_avec_code_verrouille(v_prix, p_prestation_id, p_code, v_email, v_telephone, p_forcer)
    as (prix_centimes int, prix_initial_centimes int, promotion_id uuid,
        pourcentage int, code text, refus text);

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

revoke execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text, jsonb, text, boolean)
  from public, anon;
grant execute on function creer_reservation_admin(uuid, uuid, uuid, date, time, text, text, text, jsonb, text, boolean)
  to authenticated, service_role;

-- ========================================================= creer_carte_salon
-- Même fonction qu'en 0011, avec un code promo facultatif (client = acheteur).
drop function creer_carte_salon(uuid, uuid, text, text, text, text, text);

create function creer_carte_salon(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text,
  p_code text default null,
  p_forcer boolean default false
) returns cartes_cadeaux
language plpgsql
set search_path = public
as $$
declare
  v_soin record;
  v_prix_du_jour record;
  v_carte cartes_cadeaux;
begin
  if coalesce(btrim(p_acheteur_nom), '') = ''
     or coalesce(btrim(p_beneficiaire_nom), '') = ''
     or coalesce(btrim(p_offert_par), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  select * into v_soin from soin_pour_carte(p_prestation_id, p_variante_id, true);
  select * into v_prix_du_jour
  from prix_avec_code_verrouille(v_soin.prix_centimes, p_prestation_id, p_code,
                                 p_acheteur_email, p_acheteur_telephone, p_forcer)
    as (prix_centimes int, prix_initial_centimes int, promotion_id uuid,
        pourcentage int, code text, refus text);

  insert into cartes_cadeaux (
    prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    prix_initial_centimes, promotion_id,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par,
    valable_jusqu_au, origine
  ) values (
    p_prestation_id, p_variante_id, v_soin.soin_nom, v_soin.duree_minutes,
    v_prix_du_jour.prix_centimes, v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    btrim(p_acheteur_nom), nullif(btrim(p_acheteur_email), ''), nullif(btrim(p_acheteur_telephone), ''),
    btrim(p_beneficiaire_nom), btrim(p_offert_par),
    fin_validite_carte(), 'salon'
  )
  returning * into v_carte;

  return v_carte;
end;
$$;

revoke execute on function creer_carte_salon(uuid, uuid, text, text, text, text, text, text, boolean)
  from public, anon;
grant execute on function creer_carte_salon(uuid, uuid, text, text, text, text, text, text, boolean)
  to authenticated, service_role;

-- =================================================== creer_commande_carte
-- Même fonction qu'en 0016, avec un code promo facultatif, figé sur la
-- commande. L'utilisation compte quand la carte naît (paiement).
drop function creer_commande_carte(text, uuid, uuid, text, text, text, text, text);

create function creer_commande_carte(
  p_jeton text,
  p_prestation_id uuid,
  p_variante_id uuid,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text,
  p_code text default null,
  p_forcer boolean default false
) returns commandes_cartes
language plpgsql
set search_path = public
as $$
declare
  v_soin record;
  v_prix_du_jour record;
  v_commande commandes_cartes;
begin
  if coalesce(btrim(p_acheteur_nom), '') = ''
     or coalesce(btrim(p_acheteur_email), '') = ''
     or coalesce(btrim(p_beneficiaire_nom), '') = ''
     or coalesce(btrim(p_offert_par), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  select * into v_soin from soin_pour_carte(p_prestation_id, p_variante_id, true);
  select * into v_prix_du_jour
  from prix_avec_code_verrouille(v_soin.prix_centimes, p_prestation_id, p_code,
                                 p_acheteur_email, p_acheteur_telephone, p_forcer)
    as (prix_centimes int, prix_initial_centimes int, promotion_id uuid,
        pourcentage int, code text, refus text);
  if v_prix_du_jour.prix_centimes < 50 then
    raise exception 'prix_trop_bas';
  end if;

  insert into commandes_cartes (
    jeton, prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    prix_initial_centimes, promotion_id,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par
  ) values (
    p_jeton, p_prestation_id, p_variante_id, v_soin.soin_nom, v_soin.duree_minutes,
    v_prix_du_jour.prix_centimes, v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    btrim(p_acheteur_nom), btrim(p_acheteur_email), nullif(btrim(p_acheteur_telephone), ''),
    btrim(p_beneficiaire_nom), btrim(p_offert_par)
  )
  returning * into v_commande;

  return v_commande;
end;
$$;

revoke execute on function creer_commande_carte(text, uuid, uuid, text, text, text, text, text, text, boolean)
  from public, anon;
grant execute on function creer_commande_carte(text, uuid, uuid, text, text, text, text, text, text, boolean)
  to authenticated, service_role;
