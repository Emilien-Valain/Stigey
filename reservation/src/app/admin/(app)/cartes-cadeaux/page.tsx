import { getCartesCadeaux } from "@/lib/data/cartes-cadeaux";
import { getPrestations } from "@/lib/data/prestations";
import { dateLongue } from "@/lib/carte-cadeau/pdf";
import { prixDuJourLabel, prixFigeLabel } from "@/lib/promotion/libelle";
import type { EtatCarte } from "@/lib/carte-cadeau/types";
import { getEmailsNonDelivres } from "@/lib/data/emails-non-delivres";
import { rebondCarteActionnable } from "@/lib/emails-non-delivres/regles";
import { versAlerteUI } from "@/lib/emails-non-delivres/admin";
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
  const [cartes, prestations, emails] = await Promise.all([
    getCartesCadeaux(),
    getPrestations(),
    getEmailsNonDelivres(),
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
      questions: prestations.find((p) => p.id === c.prestationId)?.questions ?? [],
      // Emails refusés qui comptent encore : carte Valide (ADR-0015).
      emailsNonDelivres: rebondCarteActionnable(c)
        ? emails.filter((e) => e.carteId === c.id).map(versAlerteUI)
        : [],
    }));

  // Vente au salon au prix du jour : celui que creer_carte_salon appliquera.
  const soins: SoinOffrable[] = prestations
    .filter((p) => p.offrable)
    .map((p) => {
      const pct = p.promotion?.pourcentage;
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
