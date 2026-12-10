-- ===================================================== carte_de_la_session
-- Page merci de l'achat en ligne : l'acheteur télécharge sa Carte cadeau. Le
-- visiteur n'a aucun accès à cartes_cadeaux ; son seul justificatif est
-- l'identifiant de la session Stripe Checkout (long, impossible à deviner),
-- reçu dans l'URL de retour de Stripe. Renvoie seulement ce qui est imprimé
-- sur la carte, et seulement pendant 7 jours après l'achat (lien qui fuite :
-- accès limité dans le temps). Aucune ligne : carte pas encore créée par le
-- webhook, session inconnue ou délai dépassé.
create function carte_de_la_session(p_session_id text)
returns table (
  numero text,
  soin_nom text,
  beneficiaire_nom text,
  offert_par text,
  valable_jusqu_au date
)
language sql
stable
security definer
set search_path = public
as $$
  select c.numero, c.soin_nom, c.beneficiaire_nom, c.offert_par, c.valable_jusqu_au
  from cartes_cadeaux c
  where c.stripe_checkout_session_id = p_session_id
    and c.origine = 'en_ligne'
    and c.created_at > now() - interval '7 days';
$$;

revoke execute on function carte_de_la_session(text) from public;
grant execute on function carte_de_la_session(text) to anon, authenticated, service_role;
