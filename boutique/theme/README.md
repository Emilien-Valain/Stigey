# Thème Stigey — shop.stigey.com

Thème Liquid de la Boutique, construit à partir de [Skeleton v1.0.0](https://github.com/Shopify/skeleton-theme/tree/v1.0.0).
Décisions : `../docs/adr/0002-theme-skeleton-et-configuration-lancement.md`.

```sh
shopify theme dev --store <boutique>.myshopify.com    # aperçu local
shopify theme check                                   # lint
shopify theme push --store <boutique>.myshopify.com   # publication
```

- CSS natif dans `assets/` et dans `{% stylesheet %}`, sans étape de build.
- La charte (polices, couleurs) se règle dans `config/settings_schema.json` et sort en variables CSS dans `snippets/css-variables.liquid`.
- Textes de la boutique : `locales/fr.default.json`.
