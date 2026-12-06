-- Réservation réglée par une Carte cadeau (ADR-0011) : la praticienne crée la
-- Réservation depuis la carte. Le soin est imposé par la carte (durée, prix et
-- Variante figés à l'achat) ; un conflit de Créneau reste le 23P01 de la
-- contrainte d'exclusion (ADR-0001). L'état de la carte suit la Réservation
-- (vue cartes_cadeaux_etat de 0006) : rien d'autre à stocker.

-- ============================================= creer_reservation_depuis_carte
-- Verrouille la carte (FOR UPDATE) avant de vérifier son état : deux créations
-- simultanées avec la même carte, ou une création pendant un remboursement,
-- s'attendent l'une l'autre et la seconde voit l'effet de la première.
-- (L'index unique partiel de 0006 reste le dernier garde-fou.)
-- SECURITY INVOKER : RLS et GRANT de la praticienne s'appliquent.
create function creer_reservation_depuis_carte(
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
  v_reservation reservations;
begin
  select * into v_carte from cartes_cadeaux where id = p_carte_id for update;
  if not found then
    raise exception 'carte_introuvable';
  end if;

  -- État calculé comme dans la vue cartes_cadeaux_etat, mais sous le verrou :
  -- seule une carte Valide sert.
  if v_carte.remboursee
     or v_carte.valable_jusqu_au < (now() at time zone 'Europe/Paris')::date
     or exists (
       select 1 from reservations
       where carte_cadeau_id = p_carte_id and statut <> 'annulee'
     ) then
    raise exception 'carte_indisponible';
  end if;

  -- Le rendez-vous a lieu au plus tard le dernier jour de validité.
  if p_jour > v_carte.valable_jusqu_au then
    raise exception 'carte_expiree_a_cette_date';
  end if;

  if coalesce(btrim(p_nom), '') = '' or coalesce(btrim(p_email), '') = '' then
    raise exception 'coordonnees_incompletes';
  end if;

  if v_carte.variante_id is not null then
    select nom into v_variante_nom from variantes_prestations where id = v_carte.variante_id;
  end if;

  insert into reservations (
    praticienne_id, prestation_id, variante_id, variante_nom, prix_centimes,
    nom, email, telephone, jour, heure_debut, heure_fin, statut, carte_cadeau_id
  ) values (
    p_praticienne_id, v_carte.prestation_id, v_carte.variante_id, v_variante_nom,
    v_carte.prix_centimes,
    btrim(p_nom), btrim(p_email), nullif(btrim(p_telephone), ''),
    p_jour, p_heure_debut, p_heure_debut + make_interval(mins => v_carte.duree_minutes),
    'confirmee', p_carte_id
  )
  returning * into v_reservation;

  return v_reservation;
end;
$$;

revoke execute on function creer_reservation_depuis_carte(uuid, uuid, date, time, text, text, text)
  from public, anon;
grant execute on function creer_reservation_depuis_carte(uuid, uuid, date, time, text, text, text)
  to authenticated, service_role;

-- ================================== Pas de remboursement d'une carte utilisée
-- L'action marquerCarteRemboursee vérifie l'état avant d'écrire, mais une
-- Réservation peut être créée entre-temps : la base tranche. L'UPDATE prend le
-- verrou de la ligne (le même que creer_reservation_depuis_carte), et chaque
-- requête de ce trigger voit donc les Réservations validées avant lui.
create function refuser_remboursement_carte_utilisee() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.remboursee and not old.remboursee and exists (
    select 1 from reservations
    where carte_cadeau_id = new.id and statut <> 'annulee'
  ) then
    raise exception 'carte_utilisee';
  end if;
  return new;
end;
$$;

create trigger cartes_cadeaux_remboursement_si_inutilisee
  before update of remboursee on cartes_cadeaux
  for each row execute function refuser_remboursement_carte_utilisee();
