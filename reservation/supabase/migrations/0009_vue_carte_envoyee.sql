-- La vue cartes_cadeaux_etat a figé c.* à sa création (0006) : elle n'expose pas
-- carte_envoyee_le (0007). On la recrée pour que l'admin affiche si, et quand,
-- la carte est partie par email. Même définition qu'en 0006.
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
