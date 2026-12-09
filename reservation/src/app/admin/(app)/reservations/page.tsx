import { getReservationsAvenir, getReservationsHistorique } from "@/lib/data/reservations";
import { getCategories, getPrestations } from "@/lib/data/prestations";
import { getPourcentagesEnCours } from "@/lib/data/promotions-en-cours";
import { jourCourtLabel } from "@/lib/calendrier";
import { heureLabel } from "@/lib/format";
import { prixDuJourLabel, prixFigeLabel } from "@/lib/promotion/libelle";
import { debutPeriode, lirePeriode } from "@/lib/periodes-reservations";
import ReservationsClient from "./ReservationsClient";
import type { GroupeSoins } from "./NouvelleReservation";

const STATUT_LABELS: Record<string, string> = {
  confirmee: "Confirmée",
  annulee: "Annulée",
  honoree: "Honorée",
  no_show: "No-show",
};

function toItem(r: Awaited<ReturnType<typeof getReservationsAvenir>>[number], actionnable: boolean) {
  return {
    id: r.id,
    jourIso: r.jour,
    jour: jourCourtLabel(r.jour),
    heure: heureLabel(r.heureDebut),
    nom: r.nom,
    email: r.email ?? "",
    telephone: r.telephone ?? "",
    origine: r.origine,
    prestation: r.prestationNom,
    prestationBase: r.prestationBase,
    duree: r.dureeLabel,
    prix:
      r.prixCentimes === null
        ? ""
        : prixFigeLabel(r.prixCentimes, r.prixInitialCentimes, r.promotionNom),
    promotionId: r.promotionId ?? "",
    promotion: r.promotionNom ?? "",
    carteCadeau: r.carteCadeauNumero ? `Carte cadeau ${r.carteCadeauNumero}` : "",
    statut: r.statut,
    statutLabel: STATUT_LABELS[r.statut] ?? r.statut,
    actionnable: actionnable && r.statut === "confirmee",
  };
}

export default async function ReservationsPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string | string[] }>;
}) {
  const { periode: brut } = await searchParams;
  const periode = lirePeriode(brut);

  const [avenir, historique, categories, prestations, pourcentages] =
    await Promise.all([
      getReservationsAvenir(),
      getReservationsHistorique(debutPeriode(periode)),
      getCategories(),
      getPrestations(),
      getPourcentagesEnCours(),
    ]);

  // Soins actifs pour la Nouvelle réservation, dans l'ordre de la praticienne,
  // au prix du jour : celui que creer_reservation_admin appliquera.
  const groupes: GroupeSoins[] = categories
    .map((c) => ({
      id: c.id,
      categorie: c.nom,
      soins: prestations
        .filter((p) => p.categorieId === c.id)
        .map((p) => {
          const pct = pourcentages.get(p.id);
          return {
            id: p.id,
            nom: p.nom,
            tarif:
              p.variantes.length > 0
                ? ""
                : `${p.duree} · ${p.prixCentimes === null ? p.prix : prixDuJourLabel(p.prixCentimes, pct)}`,
            variantes: p.variantes.map((v) => ({
              id: v.id,
              nom: v.nom,
              tarif: `${v.duree} · ${prixDuJourLabel(v.prixCentimes, pct)}`,
            })),
          };
        }),
    }))
    .filter((g) => g.soins.length > 0);

  return (
    <ReservationsClient
      avenir={avenir.map((r) => toItem(r, true))}
      historique={historique.map((r) => toItem(r, false))}
      periode={periode}
      groupes={groupes}
    />
  );
}
