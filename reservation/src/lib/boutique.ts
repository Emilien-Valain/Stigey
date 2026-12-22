// Lien vers la Boutique en ligne (Shopify, contexte séparé : ../CONTEXT-MAP.md).
// Caché tant que BOUTIQUE_URL n'est pas définie : on ne l'ajoute qu'une fois la
// boutique finie et ouverte, pour ne pas envoyer les clientes vers une vitrine
// en construction. Lu côté serveur uniquement. Sur Vercel, l'ajouter demande un
// redéploiement.
export function urlBoutique(): string | null {
  const url = process.env.BOUTIQUE_URL?.trim();
  if (!url) return null;
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}
