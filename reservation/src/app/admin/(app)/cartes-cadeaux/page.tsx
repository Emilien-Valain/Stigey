import { getCartesCadeaux } from "@/lib/data/cartes-cadeaux";
import { getPrestations } from "@/lib/data/prestations";
import { getPourcentagesEnCours } from "@/lib/data/promotions-en-cours";
import { dateLongue } from "@/lib/carte-cadeau/pdf";
import { prixDuJourLabel, prixFigeLabel } from "@/lib/promotion/libelle";
import type { EtatCarte } from "@/lib/carte-cadeau/types";
import CartesCadeauxClient, { type CarteItem, type SoinOffrable } from "./CartesCadeauxClient";

// Les cartes valides d'abord (celles qu'on cherche quand le bénéficiaire
// appelle), puis les autres ; à état égal, les plus récentes d'abord.
const RANG: Record<EtatCarte, number> = { valide: 0, utilisee: 1, expiree: 2, remboursee: 3 };

const DATE_ENVOI = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function CartesCadeauxPage() {
  const [cartes, prestations, pourcentages] = await Promise.all([
    getCartesCadeaux(),
    getPrestations(),
    getPourcentagesEnCours(),
  ]);

  const items: CarteItem[] = [...cartes]
    .sort((a, b) => RANG[a.etat] - RANG[b.etat])
    .map((c) => ({
      id: c.id,
      numero: c.numero,
      soin: c.soinNom,
      prix: prixFigeLabel(c.prixCentimes, c.prixInitialCentimes, c.promotionNom),
      beneficiaire: c.beneficiaireNom,
      offertPar: c.offertPar,
      acheteur: c.acheteurNom,
      acheteurEmail: c.acheteurEmail ?? "",
      acheteurTelephone: c.acheteurTelephone ?? "",
      valableJusquAu: c.valableJusquAu,
      finValidite: dateLongue(c.valableJusquAu),
      venduLe: dateLongue(c.createdAt.slice(0, 10)),
      origine: c.origine,
      etat: c.etat,
      envoyeeLe: c.envoyeeLe ? DATE_ENVOI.format(new Date(c.envoyeeLe)) : "",
    }));

  // Vente au salon au prix du jour : celui que creer_carte_salon appliquera.
  const soins: SoinOffrable[] = prestations
    .filter((p) => p.offrable)
    .map((p) => {
      const pct = pourcentages.get(p.id);
      const prix = p.prixCentimes === null ? p.prix : prixDuJourLabel(p.prixCentimes, pct);
      return {
        id: p.id,
        nom: p.nom,
        tarif: p.variantes.length > 0 ? "" : `${p.duree} · ${prix}`,
        variantes: p.variantes.map((v) => ({
          id: v.id,
          nom: v.nom,
          tarif: `${v.duree} · ${prixDuJourLabel(v.prixCentimes, pct)}`,
        })),
      };
    });

  return <CartesCadeauxClient cartes={items} soins={soins} />;
}
