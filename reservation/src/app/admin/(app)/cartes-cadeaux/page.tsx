import { getCartesCadeaux } from "@/lib/data/cartes-cadeaux";
import { getPrestations } from "@/lib/data/prestations";
import { dateLongue } from "@/lib/carte-cadeau/pdf";
import { prixLabel } from "@/lib/format";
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
  const [cartes, prestations] = await Promise.all([getCartesCadeaux(), getPrestations()]);

  const items: CarteItem[] = [...cartes]
    .sort((a, b) => RANG[a.etat] - RANG[b.etat])
    .map((c) => ({
      id: c.id,
      numero: c.numero,
      soin: c.soinNom,
      prix: prixLabel(c.prixCentimes),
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

  const soins: SoinOffrable[] = prestations
    .filter((p) => p.offrable)
    .map((p) => ({
      id: p.id,
      nom: p.nom,
      tarif: p.variantes.length > 0 ? "" : `${p.duree} · ${p.prix}`,
      variantes: p.variantes.map((v) => ({ id: v.id, nom: v.nom, tarif: `${v.duree} · ${v.prix}` })),
    }));

  return <CartesCadeauxClient cartes={items} soins={soins} />;
}
