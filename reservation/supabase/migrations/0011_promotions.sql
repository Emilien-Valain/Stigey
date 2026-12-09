-- Promotion : une réduction en pourcentage, datée, sur une liste de Prestations
-- (toutes leurs Variantes), appliquée automatiquement aux Réservations et aux
-- Cartes cadeaux. Le prix réduit est figé avec le prix initial et le lien vers
-- la promotion. Voir reservation/CONTEXT.md (Promotion) et
-- reservation/docs/adr/0013-promotions.md.

-- ================================================================ Promotions
create table promotions (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) between 1 and 80),
  -- Décochée par défaut : le nom reste interne à l'admin.
  nom_public boolean not null default false,
  pourcentage int not null check (pourcentage between 1 and 90),
  -- Jours de Paris, inclus ; comparés au jour où l'on réserve ou achète.
  debut date not null,
  fin date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (debut <= fin)
);

create trigger promotions_set_updated_at
  before update on promotions
  for each row execute function set_updated_at();

-- Liste choisie de Prestations : un soin ajouté plus tard n'y entre pas seul.
create table promotions_prestations (
  promotion_id uuid not null references promotions (id) on delete cascade,
  prestation_id uuid not null references prestations (id),
  primary key (promotion_id, prestation_id)
);

create index promotions_prestations_prestation_idx on promotions_prestations (prestation_id);

-- ============================================================ Accès (RLS)
-- anon : seulement les promotions en cours au jour de Paris, et leurs
-- liaisons, sans le nom (interne tant qu'il n'est pas public : le site passe
-- par promotions_en_cours()). authenticated (la praticienne) : tout.
alter table promotions enable row level security;
alter table promotions_prestations enable row level security;

create policy "promotions_public_read_en_cours" on promotions
  for select to anon
  using ((now() at time zone 'Europe/Paris')::date between debut and fin);

create policy "promotions_praticienne_all" on promotions
  for all to authenticated
  using (true)
  with check (true);

create policy "promotions_prestations_public_read_en_cours" on promotions_prestations
  for select to anon
  using (exists (select 1 from promotions p where p.id = promotion_id));

create policy "promotions_prestations_praticienne_all" on promotions_prestations
  for all to authenticated
  using (true)
  with check (true);

revoke all on promotions, promotions_prestations from anon, authenticated;
grant select (id, nom_public, pourcentage, debut, fin) on promotions to anon;
grant select on promotions_prestations to anon;
grant select, insert, update, delete on promotions, promotions_prestations to authenticated;
grant all on promotions, promotions_prestations to service_role;

-- ======================================================= Pas de chevauchement
-- Une Prestation est dans au plus une promotion à une date donnée. Vérifié à
-- l'ajout d'une liaison et au changement de dates d'une promotion, même par
-- une écriture directe. Le verrou sérialise deux enregistrements concurrents
-- (une seule praticienne : aucun coût). Le détail (JSON) nomme le soin et la
-- promotion déjà présente, pour le message de l'admin.
create function verifier_chevauchement_promotion(p_promotion_id uuid) returns void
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
   and autre.debut <= moi.fin and moi.debut <= autre.fin
  join prestations pr on pr.id = lien.prestation_id
  where moi.id = p_promotion_id
  order by autre.debut, pr.nom
  limit 1;

  if found then
    raise exception 'promotion_chevauchement'
      using detail = jsonb_build_object('soin', v_conflit.soin, 'promotion', v_conflit.promotion)::text;
  end if;
end;
$$;

revoke execute on function verifier_chevauchement_promotion(uuid) from public, anon, authenticated;

create function promotions_prestations_chevauchement() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform verifier_chevauchement_promotion(new.promotion_id);
  return null;
end;
$$;

create trigger promotions_prestations_chevauchement
  after insert or update on promotions_prestations
  for each row execute function promotions_prestations_chevauchement();

create function promotions_chevauchement() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform verifier_chevauchement_promotion(new.id);
  return null;
end;
$$;

create trigger promotions_chevauchement
  after update of debut, fin on promotions
  for each row execute function promotions_chevauchement();

-- ===================================================== Prix figés (snapshot)
-- prix_centimes reste le prix réellement dû ou payé. Sans promotion, les deux
-- colonnes restent nulles. Pas de « on delete » : une promotion utilisée ne
-- se supprime pas (trigger ci-dessous pour un message clair).
alter table reservations
  add column prix_initial_centimes int check (prix_initial_centimes >= 0),
  add column promotion_id uuid references promotions (id);

alter table cartes_cadeaux
  add column prix_initial_centimes int check (prix_initial_centimes >= 0),
  add column promotion_id uuid references promotions (id);

create index reservations_promotion_idx on reservations (promotion_id)
  where promotion_id is not null;
create index cartes_cadeaux_promotion_idx on cartes_cadeaux (promotion_id)
  where promotion_id is not null;

create function promotions_refuser_suppression_utilisee() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from reservations where promotion_id = old.id)
     or exists (select 1 from cartes_cadeaux where promotion_id = old.id) then
    raise exception 'promotion_utilisee';
  end if;
  return old;
end;
$$;

create trigger promotions_refuser_suppression_utilisee
  before delete on promotions
  for each row execute function promotions_refuser_suppression_utilisee();

-- La vue a figé c.* à sa création (0009) : on la recrée pour exposer le prix
-- initial et la promotion. Même définition qu'en 0009.
drop view cartes_cadeaux_etat;

create view cartes_cadeaux_etat
with (security_invoker = true)
as
select
  c.*,
  r.id as reservation_id,
  case
    when c.remboursee then 'remboursee'
    when r.id is not null then 'utilisee'
    when c.valable_jusqu_au < (now() at time zone 'Europe/Paris')::date then 'expiree'
    else 'valide'
  end as etat
from cartes_cadeaux c
left join reservations r
  on r.carte_cadeau_id = c.id and r.statut <> 'annulee';

revoke all on cartes_cadeaux_etat from anon, authenticated;
grant select on cartes_cadeaux_etat to authenticated, service_role;

-- ================================================================ Prix du jour
-- La règle, à un seul endroit : tarif (de la Prestation ou de la Variante)
-- moins la promotion en cours ce jour-là sur la Prestation, arrondi à l'euro
-- inférieur (45 € à -15 % = 38,25 € → 38 €). Sans promotion : prix inchangé,
-- prix_initial_centimes et promotion_id nuls. SECURITY INVOKER : appelée par
-- anon, elle ne voit que les promotions en cours (RLS).
create function prix_du_jour(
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
      and p_jour between pr.debut and pr.fin
    limit 1
  ) p on true;
$$;

revoke execute on function prix_du_jour(int, uuid, date) from public;
grant execute on function prix_du_jour(int, uuid, date) to anon, authenticated, service_role;

-- ======================================================== Lecture publique
-- Pour le site : chaque Prestation active dans une promotion en cours, avec le
-- pourcentage, la date de fin et le nom seulement s'il est public.
-- SECURITY DEFINER : anon n'a pas le droit de lire la colonne nom.
create function promotions_en_cours()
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
  where (now() at time zone 'Europe/Paris')::date between p.debut and p.fin;
$$;

revoke execute on function promotions_en_cours() from public;
grant execute on function promotions_en_cours() to anon, authenticated, service_role;

-- ====================================================== enregistrer_promotion
-- Création (sans id) ou modification (avec id) d'une promotion et de sa liste
-- complète de Prestations, en une transaction. p_donnees :
--   { id?, nom, nom_public?, pourcentage, debut, fin, prestation_ids: [uuid] }
-- La liste est remplacée en entier. Les Réservations et Cartes déjà créées
-- gardent leur prix figé. SECURITY INVOKER : RLS et GRANT de la praticienne.
create function enregistrer_promotion(p_donnees jsonb) returns promotions
language plpgsql
set search_path = public
as $$
declare
  v_id uuid := nullif(p_donnees ->> 'id', '')::uuid;
  v_nom text := btrim(coalesce(p_donnees ->> 'nom', ''));
  v_pourcentage int := (p_donnees ->> 'pourcentage')::int;
  v_debut date := nullif(p_donnees ->> 'debut', '')::date;
  v_fin date := nullif(p_donnees ->> 'fin', '')::date;
  v_prestation_ids uuid[];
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
  if exists (
    select 1 from unnest(v_prestation_ids) as i(id)
    where not exists (select 1 from prestations where prestations.id = i.id)
  ) then
    raise exception 'prestation_introuvable';
  end if;

  if v_id is null then
    insert into promotions (nom, nom_public, pourcentage, debut, fin)
    values (v_nom, coalesce((p_donnees ->> 'nom_public')::boolean, false),
            v_pourcentage, v_debut, v_fin)
    returning * into v_promotion;
  else
    -- Liaisons retirées avant de changer les dates : un soin qui quitte la
    -- promotion ne doit pas provoquer un faux chevauchement.
    delete from promotions_prestations where promotion_id = v_id;

    update promotions set
      nom = v_nom,
      nom_public = coalesce((p_donnees ->> 'nom_public')::boolean, false),
      pourcentage = v_pourcentage,
      debut = v_debut,
      fin = v_fin
    where id = v_id
    returning * into v_promotion;

    if not found then
      raise exception 'promotion_introuvable';
    end if;
  end if;

  insert into promotions_prestations (promotion_id, prestation_id)
  select v_promotion.id, unnest(v_prestation_ids);

  return v_promotion;
end;
$$;

revoke execute on function enregistrer_promotion(jsonb) from public, anon;
grant execute on function enregistrer_promotion(jsonb) to authenticated, service_role;

-- ======================================================== terminer_promotion
-- « Terminer maintenant » : la date de fin devient aujourd'hui (Paris), jour
-- inclus. Une promotion déjà terminée garde sa date ; une promotion à venir
-- se supprime plutôt (promotion_a_venir).
create function terminer_promotion(p_id uuid) returns promotions
language plpgsql
set search_path = public
as $$
declare
  v_aujourdhui date := (now() at time zone 'Europe/Paris')::date;
  v_promotion promotions;
begin
  select * into v_promotion from promotions where id = p_id for update;
  if not found then
    raise exception 'promotion_introuvable';
  end if;
  if v_promotion.debut > v_aujourdhui then
    raise exception 'promotion_a_venir';
  end if;
  if v_promotion.fin <= v_aujourdhui then
    return v_promotion;
  end if;

  update promotions set fin = v_aujourdhui where id = p_id
  returning * into v_promotion;
  return v_promotion;
end;
$$;

revoke execute on function terminer_promotion(uuid) from public, anon;
grant execute on function terminer_promotion(uuid) to authenticated, service_role;

-- ========================================================= creer_reservation
-- Même fonction qu'en 0005, au prix du jour (jour où l'on réserve, à Paris).
create or replace function creer_reservation(
  p_prestation_id uuid,
  p_praticienne_id uuid,
  p_jour date,
  p_heure_debut time,
  p_nom text,
  p_email text,
  p_telephone text,
  p_variante_id uuid default null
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

  select * into v_prix_du_jour from prix_du_jour(v_prix, p_prestation_id);

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    prix_initial_centimes, promotion_id,
    nom, email, telephone, jour, heure_debut, heure_fin, statut
  ) values (
    p_praticienne_id, p_prestation_id, p_variante_id, v_variante_nom, v_prix_du_jour.prix_centimes,
    v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    trim(p_nom), trim(p_email), p_telephone,
    p_jour, p_heure_debut, p_heure_debut + (v_duree || ' minutes')::interval, 'confirmee'
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

-- =================================================== creer_reservation_admin
-- Même fonction qu'en 0010, au prix du jour (jour où l'on réserve, à Paris).
create or replace function creer_reservation_admin(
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
  v_prix_du_jour record;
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

  select * into v_prix_du_jour from prix_du_jour(v_prix, p_prestation_id);

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    prix_initial_centimes, promotion_id,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, origine
  ) values (
    p_praticienne_id, p_prestation_id, p_variante_id, v_variante_nom, v_prix_du_jour.prix_centimes,
    v_prix_du_jour.prix_initial_centimes, v_prix_du_jour.promotion_id,
    btrim(p_nom), v_email, v_telephone,
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_duree),
    'confirmee', 'salon'
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

-- ========================================================= creer_carte_salon
-- Même fonction qu'en 0006, au prix du jour (jour de la vente, à Paris).
create or replace function creer_carte_salon(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text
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
  select * into v_prix_du_jour from prix_du_jour(v_soin.prix_centimes, p_prestation_id);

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

-- ==================================================== enregistrer_carte_payee
-- Même fonction qu'en 0006, avec la promotion et le prix initial venus des
-- métadonnées de la session Stripe, figés tels quels : le prix payé reste
-- p_prix_centimes, même si la promotion s'est terminée avant le webhook. Une
-- promotion supprimée entre-temps n'est plus liée (le prix initial reste).
-- L'ancienne signature est retirée : un appel à 9 arguments retombe sur
-- celle-ci (valeurs par défaut), sans ambiguïté.
drop function enregistrer_carte_payee(text, uuid, uuid, int, text, text, text, text, text);

create function enregistrer_carte_payee(
  p_session_id text,
  p_prestation_id uuid,
  p_variante_id uuid,
  p_prix_centimes int,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text,
  p_promotion_id uuid default null,
  p_prix_initial_centimes int default null
) returns cartes_cadeaux
language plpgsql
security definer
set search_path = public
as $$
declare
  v_soin record;
  v_promotion_id uuid;
  v_carte cartes_cadeaux;
begin
  select * into v_carte from cartes_cadeaux where stripe_checkout_session_id = p_session_id;
  if found then
    return v_carte;
  end if;

  if coalesce(btrim(p_session_id), '') = ''
     or coalesce(btrim(p_acheteur_nom), '') = ''
     or coalesce(btrim(p_acheteur_email), '') = ''
     or coalesce(btrim(p_beneficiaire_nom), '') = ''
     or coalesce(btrim(p_offert_par), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  select * into v_soin from soin_pour_carte(p_prestation_id, p_variante_id, false);
  select id into v_promotion_id from promotions where id = p_promotion_id;

  insert into cartes_cadeaux (
    prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    prix_initial_centimes, promotion_id,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par,
    valable_jusqu_au, origine, stripe_checkout_session_id
  ) values (
    p_prestation_id, p_variante_id, v_soin.soin_nom, v_soin.duree_minutes, p_prix_centimes,
    p_prix_initial_centimes, v_promotion_id,
    btrim(p_acheteur_nom), btrim(p_acheteur_email), nullif(btrim(p_acheteur_telephone), ''),
    btrim(p_beneficiaire_nom), btrim(p_offert_par),
    fin_validite_carte(), 'en_ligne', p_session_id
  )
  -- Deux livraisons simultanées : la seconde ne crée rien et relit la carte.
  on conflict (stripe_checkout_session_id) do nothing
  returning * into v_carte;

  if not found then
    select * into v_carte from cartes_cadeaux where stripe_checkout_session_id = p_session_id;
  end if;

  return v_carte;
end;
$$;

revoke execute on function enregistrer_carte_payee(text, uuid, uuid, int, text, text, text, text, text, uuid, int)
  from public, anon, authenticated;
grant execute on function enregistrer_carte_payee(text, uuid, uuid, int, text, text, text, text, text, uuid, int)
  to service_role;
