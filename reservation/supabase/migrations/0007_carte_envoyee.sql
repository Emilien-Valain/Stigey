-- Envoi unique de la carte par email (ADR-0011). Stripe peut relivrer
-- checkout.session.completed (et async_payment_succeeded arrive en plus pour un
-- paiement différé) : le webhook « réserve » l'envoi par un UPDATE atomique
--   update cartes_cadeaux set carte_envoyee_le = now()
--   where id = $1 and carte_envoyee_le is null returning id
-- et n'envoie les emails que s'il a obtenu la ligne. Null = pas encore envoyée
-- par le webhook (vente au salon : l'envoi passe par l'admin).
-- La vue cartes_cadeaux_etat (c.* figé à sa création) ne l'expose pas : elle
-- ne sert qu'au webhook.
alter table cartes_cadeaux add column carte_envoyee_le timestamptz;
