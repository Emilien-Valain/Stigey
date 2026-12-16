-- ================================================== Emails non délivrés
-- ADR-0015 : un email envoyé à un client a été refusé par sa messagerie
-- (webhook Resend `email.bounced`). Une ligne par (cible, type d'email) : un
-- nouveau refus du même email met la ligne à jour. Pas d'historique : la ligne
-- disparaît quand la praticienne renvoie l'email ou le marque comme traité.
-- La cible est retrouvée par les tags Resend posés à l'envoi.
create table emails_non_delivres (
  id uuid primary key default gen_random_uuid(),
  type text not null
    constraint emails_non_delivres_type_check
    check (type in ('confirmation', 'report', 'annulation', 'rappel', 'carte_cadeau')),
  reservation_id uuid references reservations (id) on delete cascade,
  carte_id uuid references cartes_cadeaux (id) on delete cascade,
  -- Adresse qui a refusé l'email (peut différer de l'adresse actuelle si elle
  -- a été corrigée depuis).
  adresse text not null,
  sujet text not null default '',
  -- Réponse du serveur destinataire (« 550 5.1.1 … »).
  raison text,
  -- Refus ponctuel (filtre anti-spam, boîte pleine) plutôt qu'adresse morte.
  temporaire boolean not null default false,
  survenu_le timestamptz not null default now(),
  constraint emails_non_delivres_une_cible check (num_nonnulls(reservation_id, carte_id) = 1)
);

create unique index emails_non_delivres_reservation_type_idx
  on emails_non_delivres (reservation_id, type) where reservation_id is not null;
create unique index emails_non_delivres_carte_type_idx
  on emails_non_delivres (carte_id, type) where carte_id is not null;

alter table emails_non_delivres enable row level security;

-- Aucun accès anon. La praticienne lit et supprime (« traité ») ; le webhook
-- écrit via noter_email_non_delivre (service_role).
create policy "emails_non_delivres_praticienne_all" on emails_non_delivres
  for all to authenticated
  using (true)
  with check (true);

revoke all on emails_non_delivres from anon, authenticated;
grant select, delete on emails_non_delivres to authenticated;
grant all on emails_non_delivres to service_role;

-- Enregistre (ou met à jour) le refus d'un email. PostgREST ne sait pas viser
-- un index unique partiel en `on conflict` : d'où cette fonction.
create function noter_email_non_delivre(
  p_type text,
  p_reservation_id uuid,
  p_carte_id uuid,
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
  else
    insert into emails_non_delivres (type, carte_id, adresse, sujet, raison, temporaire)
    values (p_type, p_carte_id, p_adresse, coalesce(p_sujet, ''), p_raison, p_temporaire)
    on conflict (carte_id, type) where carte_id is not null
    do update set adresse = excluded.adresse, sujet = excluded.sujet, raison = excluded.raison,
      temporaire = excluded.temporaire, survenu_le = now();
  end if;
end;
$$;

revoke execute on function noter_email_non_delivre(text, uuid, uuid, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function noter_email_non_delivre(text, uuid, uuid, text, text, text, boolean)
  to service_role;
