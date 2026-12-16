-- ============================================ Commande de carte en attente
-- ADR-0015 : la praticienne prend une commande de Carte cadeau (par
-- téléphone, par exemple) et envoie à l'acheteur un lien de paiement en ligne.
-- La carte n'existe qu'une fois payée (ADR-0011) : en attendant, seule la
-- commande existe, sans numéro ni PDF. Soin et prix sont figés à la commande
-- (prix du jour, promotion comprise).
-- Accès : la praticienne (admin) ; la page publique de paiement et le webhook
-- Stripe passent par le serveur (service_role), le jeton du lien servant de
-- justificatif.
create table commandes_cartes (
  id uuid primary key default gen_random_uuid(),
  -- Jeton du lien /carte-cadeau/payer/<jeton> : long, aléatoire, impossible à deviner.
  jeton text not null unique check (length(jeton) >= 32),
  prestation_id uuid not null references prestations (id),
  variante_id uuid references variantes_prestations (id),
  soin_nom text not null check (length(btrim(soin_nom)) > 0),
  duree_minutes int not null check (duree_minutes > 0),
  -- Montant minimal d'un paiement Stripe : 0,50 €.
  prix_centimes int not null check (prix_centimes >= 50),
  prix_initial_centimes int,
  promotion_id uuid references promotions (id) on delete set null,
  acheteur_nom text not null check (length(btrim(acheteur_nom)) > 0),
  acheteur_email text not null check (acheteur_email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  acheteur_telephone text,
  beneficiaire_nom text not null check (length(btrim(beneficiaire_nom)) > 0),
  offert_par text not null check (length(btrim(offert_par)) > 0),
  -- Lien valable 30 jours ; « Renvoyer » le prolonge de 30 jours.
  expire_le timestamptz not null default now() + interval '30 days',
  annulee boolean not null default false,
  -- La carte créée au paiement.
  carte_id uuid unique references cartes_cadeaux (id),
  -- Dernière session Checkout ouverte : réutilisée tant qu'elle est ouverte,
  -- pour ne pas faire payer deux fois depuis deux onglets.
  stripe_checkout_session_id text,
  lien_envoye_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index commandes_cartes_prestation_idx on commandes_cartes (prestation_id);

create trigger commandes_cartes_set_updated_at
  before update on commandes_cartes
  for each row execute function set_updated_at();

-- État calculé, jamais stocké : payee > annulee > expiree > en_attente.
create view commandes_cartes_etat
with (security_invoker = true)
as
select
  c.*,
  case
    when c.carte_id is not null then 'payee'
    when c.annulee then 'annulee'
    when c.expire_le < now() then 'expiree'
    else 'en_attente'
  end as etat
from commandes_cartes c;

alter table commandes_cartes enable row level security;

create policy "commandes_cartes_praticienne_all" on commandes_cartes
  for all to authenticated
  using (true)
  with check (true);

-- Pas de DELETE : une commande s'annule.
revoke all on commandes_cartes, commandes_cartes_etat from anon, authenticated;
grant select, insert, update on commandes_cartes to authenticated;
grant select on commandes_cartes_etat to authenticated, service_role;
grant all on commandes_cartes to service_role;

-- =================================================== creer_commande_carte
-- Comme creer_carte_salon : soin vendable, prix du jour, figés sur la commande.
create function creer_commande_carte(
  p_jeton text,
  p_prestation_id uuid,
  p_variante_id uuid,
  p_acheteur_nom text,
  p_acheteur_email text,
  p_acheteur_telephone text,
  p_beneficiaire_nom text,
  p_offert_par text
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
  select * into v_prix_du_jour from prix_du_jour(v_soin.prix_centimes, p_prestation_id);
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

revoke execute on function creer_commande_carte(text, uuid, uuid, text, text, text, text, text)
  from public, anon;
grant execute on function creer_commande_carte(text, uuid, uuid, text, text, text, text, text)
  to authenticated, service_role;

-- ============================================ enregistrer_carte_de_commande
-- Webhook Stripe : la commande est payée, la carte naît, avec le soin et le
-- prix figés sur la commande (pas ceux du moment). Validité de 6 mois à partir
-- du paiement. Idempotente : une commande = une carte ; une relivraison (ou un
-- second paiement de la même commande) renvoie la carte existante. Une
-- commande annulée ou expirée entre-temps est honorée quand même : le
-- paiement a eu lieu.
create function enregistrer_carte_de_commande(
  p_commande_id uuid,
  p_session_id text,
  p_prix_centimes int
) returns cartes_cadeaux
language plpgsql
security definer
set search_path = public
as $$
declare
  v_commande commandes_cartes;
  v_carte cartes_cadeaux;
begin
  select * into v_commande from commandes_cartes where id = p_commande_id for update;
  if not found then
    raise exception 'commande_introuvable';
  end if;

  if v_commande.carte_id is not null then
    select * into v_carte from cartes_cadeaux where id = v_commande.carte_id;
    return v_carte;
  end if;

  insert into cartes_cadeaux (
    prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
    prix_initial_centimes, promotion_id,
    acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par,
    valable_jusqu_au, origine, stripe_checkout_session_id
  ) values (
    v_commande.prestation_id, v_commande.variante_id, v_commande.soin_nom, v_commande.duree_minutes,
    p_prix_centimes, v_commande.prix_initial_centimes, v_commande.promotion_id,
    v_commande.acheteur_nom, v_commande.acheteur_email, v_commande.acheteur_telephone,
    v_commande.beneficiaire_nom, v_commande.offert_par,
    fin_validite_carte(), 'en_ligne', p_session_id
  )
  returning * into v_carte;

  update commandes_cartes set carte_id = v_carte.id where id = p_commande_id;
  return v_carte;
end;
$$;

revoke execute on function enregistrer_carte_de_commande(uuid, text, int)
  from public, anon, authenticated;
grant execute on function enregistrer_carte_de_commande(uuid, text, int) to service_role;

-- ============================================ Emails non délivrés (0015)
-- L'email du lien de paiement est suivi comme les autres (ADR-0015).
alter table emails_non_delivres
  add column commande_id uuid references commandes_cartes (id) on delete cascade;
alter table emails_non_delivres drop constraint emails_non_delivres_type_check;
alter table emails_non_delivres add constraint emails_non_delivres_type_check
  check (type in ('confirmation', 'report', 'annulation', 'rappel', 'carte_cadeau', 'lien_paiement'));
alter table emails_non_delivres drop constraint emails_non_delivres_une_cible;
alter table emails_non_delivres add constraint emails_non_delivres_une_cible
  check (num_nonnulls(reservation_id, carte_id, commande_id) = 1);
create unique index emails_non_delivres_commande_type_idx
  on emails_non_delivres (commande_id, type) where commande_id is not null;

drop function noter_email_non_delivre(text, uuid, uuid, text, text, text, boolean);

create function noter_email_non_delivre(
  p_type text,
  p_reservation_id uuid,
  p_carte_id uuid,
  p_commande_id uuid,
  p_adresse text,
  p_sujet text,
  p_raison text,
  p_temporaire boolean
)
returns void
language plpgsql
set search_path = public
as $$
begin
  if p_reservation_id is not null then
    insert into emails_non_delivres (type, reservation_id, adresse, sujet, raison, temporaire)
    values (p_type, p_reservation_id, p_adresse, coalesce(p_sujet, ''), p_raison, p_temporaire)
    on conflict (reservation_id, type) where reservation_id is not null
    do update set adresse = excluded.adresse, sujet = excluded.sujet, raison = excluded.raison,
      temporaire = excluded.temporaire, survenu_le = now();
  elsif p_carte_id is not null then
    insert into emails_non_delivres (type, carte_id, adresse, sujet, raison, temporaire)
    values (p_type, p_carte_id, p_adresse, coalesce(p_sujet, ''), p_raison, p_temporaire)
    on conflict (carte_id, type) where carte_id is not null
    do update set adresse = excluded.adresse, sujet = excluded.sujet, raison = excluded.raison,
      temporaire = excluded.temporaire, survenu_le = now();
  else
    insert into emails_non_delivres (type, commande_id, adresse, sujet, raison, temporaire)
    values (p_type, p_commande_id, p_adresse, coalesce(p_sujet, ''), p_raison, p_temporaire)
    on conflict (commande_id, type) where commande_id is not null
    do update set adresse = excluded.adresse, sujet = excluded.sujet, raison = excluded.raison,
      temporaire = excluded.temporaire, survenu_le = now();
  end if;
end;
$$;

revoke execute on function noter_email_non_delivre(text, uuid, uuid, uuid, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function noter_email_non_delivre(text, uuid, uuid, uuid, text, text, text, boolean)
  to service_role;
