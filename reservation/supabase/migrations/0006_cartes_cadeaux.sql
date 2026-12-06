-- Cartes cadeaux : un soin payé d'avance pour un bénéficiaire, au nom et au
-- prix figés à l'achat. Achetée en ligne (Stripe, seul paiement en ligne du
-- contexte) ou vendue au salon. Voir reservation/CONTEXT.md (Carte cadeau,
-- Offrable) et reservation/docs/adr/0011-carte-cadeau-paiement-en-ligne.md.

-- ================================================================ Offrable
-- Retire un soin de la vente en carte cadeau. Coché par défaut.
alter table prestations add column offrable boolean not null default true;

-- ==================================================================== Numéro
-- « STG- » + 4 caractères sans ambiguïté à la lecture (ni 0/O, ni 1/I/L).
-- Tire au hasard et retire en cas de collision ; l'index unique sur numero
-- reste le garde-fou contre une collision entre deux transactions concurrentes.
create function generer_numero_carte() returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_numero text;
begin
  loop
    -- random() suffit : le numéro identifie la carte, il ne protège rien (aucune
    -- lecture publique par numéro).
    select 'STG-' || string_agg(substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1), '')
    into v_numero
    from generate_series(1, 4);

    exit when not exists (select 1 from cartes_cadeaux where numero = v_numero);
  end loop;
  return v_numero;
end;
$$;

-- ============================================================ Cartes cadeaux
create table cartes_cadeaux (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique
    check (numero ~ '^STG-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$'),
  prestation_id uuid not null references prestations (id),
  variante_id uuid references variantes_prestations (id),
  -- Instantané pris à l'achat : modifier ou désactiver le soin ne réécrit
  -- jamais une carte (ADR-0011, comme une Réservation en ADR-0010).
  soin_nom text not null check (length(btrim(soin_nom)) > 0),
  duree_minutes int not null check (duree_minutes > 0),
  prix_centimes int not null check (prix_centimes >= 0),
  acheteur_nom text not null check (length(btrim(acheteur_nom)) > 0),
  acheteur_email text check (acheteur_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  acheteur_telephone text,
  beneficiaire_nom text not null check (length(btrim(beneficiaire_nom)) > 0),
  offert_par text not null check (length(btrim(offert_par)) > 0),
  valable_jusqu_au date not null,
  origine text not null check (origine in ('en_ligne', 'salon')),
  -- Idempotence du webhook : une session Checkout = une carte.
  stripe_checkout_session_id text unique,
  -- Seul statut stocké : Utilisée et Expirée sont calculés (vue plus bas).
  remboursee boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- En ligne : payée via Stripe, et l'acheteur reçoit le PDF par email.
  check ((origine = 'en_ligne') = (stripe_checkout_session_id is not null)),
  check (origine <> 'en_ligne' or acheteur_email is not null)
);

alter table cartes_cadeaux alter column numero set default generer_numero_carte();

create index cartes_cadeaux_prestation_idx on cartes_cadeaux (prestation_id);
create index cartes_cadeaux_variante_idx on cartes_cadeaux (variante_id)
  where variante_id is not null;

create trigger cartes_cadeaux_set_updated_at
  before update on cartes_cadeaux
  for each row execute function set_updated_at();

alter table cartes_cadeaux enable row level security;

-- Aucun accès anon : les données de l'acheteur sont privées. Le webhook écrit
-- via enregistrer_carte_payee (service_role) ; la praticienne gère tout.
create policy "cartes_cadeaux_praticienne_all" on cartes_cadeaux
  for all to authenticated
  using (true)
  with check (true);

-- Pas de DELETE : une carte se rembourse, ne se supprime pas.
revoke all on cartes_cadeaux from anon, authenticated;
grant select, insert, update on cartes_cadeaux to authenticated;
grant all on cartes_cadeaux to service_role;

revoke execute on function generer_numero_carte() from public, anon;
grant execute on function generer_numero_carte() to authenticated, service_role;

-- ======================================= Réservation réglée par une carte
alter table reservations
  add column carte_cadeau_id uuid references cartes_cadeaux (id);

-- Une seule Réservation active par carte. Une Annulation libère la carte ;
-- un No-show ou une Réservation honorée la consomment.
create unique index reservations_carte_cadeau_active_idx
  on reservations (carte_cadeau_id)
  where carte_cadeau_id is not null and statut <> 'annulee';

-- ================================================================ État calculé
-- Jamais stocké (pas de tâche planifiée, comme les Créneaux en ADR-0006).
-- Ordre : Remboursée, puis Utilisée, puis Expirée (date passée à Paris),
-- sinon Valide. security_invoker : la RLS de cartes_cadeaux et de
-- reservations s'applique à qui lit la vue.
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

-- ============================================ Soin à figer sur une carte
-- Nom (« Prestation – Variante »), durée et tarif actuel du soin.
--   * p_vendable = true (vente au salon) : la Prestation doit être active et
--     offrable, et la Variante active, comme pour une Réservation ;
--   * p_vendable = false (paiement déjà encaissé) : le soin est figé même s'il
--     a été modifié ou désactivé entre le paiement et le webhook.
create function soin_pour_carte(
  p_prestation_id uuid,
  p_variante_id uuid,
  p_vendable boolean,
  out soin_nom text,
  out duree_minutes int,
  out prix_centimes int
)
language plpgsql
stable
set search_path = public
as $$
declare
  v_prestation prestations;
  v_variante variantes_prestations;
  v_a_des_variantes boolean;
begin
  select * into v_prestation from prestations where id = p_prestation_id;
  if not found then
    raise exception 'prestation_introuvable';
  end if;
  if p_vendable and not (v_prestation.actif and v_prestation.offrable) then
    raise exception 'prestation_non_offrable';
  end if;

  if p_variante_id is not null then
    select * into v_variante
    from variantes_prestations
    where id = p_variante_id
      and prestation_id = p_prestation_id
      and (actif or not p_vendable);
    if not found then
      raise exception 'variante_invalide';
    end if;
    soin_nom := v_prestation.nom || ' – ' || v_variante.nom;
    duree_minutes := v_variante.duree_minutes;
    prix_centimes := v_variante.prix_centimes;
    return;
  end if;

  select exists (
    select 1 from variantes_prestations where prestation_id = p_prestation_id and actif
  ) into v_a_des_variantes;
  if v_a_des_variantes or v_prestation.duree_minutes is null then
    raise exception 'variante_invalide';
  end if;

  soin_nom := v_prestation.nom;
  duree_minutes := v_prestation.duree_minutes;
  prix_centimes := v_prestation.prix_centimes;
end;
$$;

revoke execute on function soin_pour_carte(uuid, uuid, boolean) from public, anon;
grant execute on function soin_pour_carte(uuid, uuid, boolean) to authenticated, service_role;

-- Fin de validité : date d'achat à Paris + 6 mois.
create function fin_validite_carte() returns date
language sql
stable
as $$
  select ((now() at time zone 'Europe/Paris')::date + interval '6 months')::date;
$$;

revoke execute on function fin_validite_carte() from public, anon;
grant execute on function fin_validite_carte() to authenticated, service_role;

-- ==================================================== enregistrer_carte_payee
-- Appelée par le webhook Stripe (checkout.session.completed) avec le client
-- service_role : la carte n'existe qu'une fois le paiement confirmé.
-- Idempotente : une relivraison du webhook (même p_session_id) renvoie la
-- carte déjà enregistrée, sans en créer une autre. p_prix_centimes est le
-- montant réellement payé (celui de la session Stripe).
create function enregistrer_carte_payee(
  p_session_id text,
  p_prestation_id uuid,
  p_variante_id uuid,
  p_prix_centimes int,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text
) returns cartes_cadeaux
language plpgsql
security definer
set search_path = public
as $$
declare
  v_soin record;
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

  insert into cartes_cadeaux (
    prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par,
    valable_jusqu_au, origine, stripe_checkout_session_id
  ) values (
    p_prestation_id, p_variante_id, v_soin.soin_nom, v_soin.duree_minutes, p_prix_centimes,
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

revoke execute on function enregistrer_carte_payee(text, uuid, uuid, int, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function enregistrer_carte_payee(text, uuid, uuid, int, text, text, text, text, text)
  to service_role;

-- ========================================================= creer_carte_salon
-- Vente sur place (TPE, espèces), sans Stripe : prix = tarif actuel du soin,
-- email de l'acheteur facultatif. SECURITY INVOKER : RLS et GRANT de la
-- praticienne s'appliquent.
create function creer_carte_salon(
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
  v_carte cartes_cadeaux;
begin
  if coalesce(btrim(p_acheteur_nom), '') = ''
     or coalesce(btrim(p_beneficiaire_nom), '') = ''
     or coalesce(btrim(p_offert_par), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  select * into v_soin from soin_pour_carte(p_prestation_id, p_variante_id, true);

  insert into cartes_cadeaux (
    prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par,
    valable_jusqu_au, origine
  ) values (
    p_prestation_id, p_variante_id, v_soin.soin_nom, v_soin.duree_minutes, v_soin.prix_centimes,
    btrim(p_acheteur_nom), nullif(btrim(p_acheteur_email), ''), nullif(btrim(p_acheteur_telephone), ''),
    btrim(p_beneficiaire_nom), btrim(p_offert_par),
    fin_validite_carte(), 'salon'
  )
  returning * into v_carte;

  return v_carte;
end;
$$;

revoke execute on function creer_carte_salon(uuid, uuid, text, text, text, text, text)
  from public, anon;
grant execute on function creer_carte_salon(uuid, uuid, text, text, text, text, text)
  to authenticated, service_role;

-- ======================================================== enregistrer_prestation
-- Même fonction qu'en 0005, avec la case Offrable : p_donnees ->> 'offrable'
-- absent ou null = offrable (défaut de la case).
create or replace function enregistrer_prestation(
  p_id uuid,
  p_donnees jsonb,
  p_variantes jsonb default '[]'::jsonb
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

  return v_id;
end;
$$;
