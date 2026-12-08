// Achat de Carte cadeau en ligne (ADR-0011) : ouvert seulement quand Stripe
// est configuré (clé secrète et secret du webhook). Sans eux, le site cache
// les liens « Offrir » et /carte-cadeau répond 404 ; la vente au salon et la
// réservation depuis une carte restent disponibles dans l'admin.
// Lu côté serveur uniquement. Sur Vercel, ajouter les clés demande un redéploiement.
export function venteEnLigneOuverte(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET);
}
