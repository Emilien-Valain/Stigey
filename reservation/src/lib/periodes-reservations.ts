// Période de l'Historique des réservations (admin) : filtrée côté serveur,
// portée par l'URL (?periode=). Hors du composant client pour que la page
// serveur puisse lire les valeurs.
export const PERIODES = [
  { valeur: "30j", label: "30 derniers jours" },
  { valeur: "3m", label: "3 derniers mois" },
  { valeur: "12m", label: "12 derniers mois" },
  { valeur: "tout", label: "Tout l'historique" },
] as const;

export type Periode = (typeof PERIODES)[number]["valeur"];

export const PERIODE_DEFAUT: Periode = "3m";

export function lirePeriode(brut: string | string[] | undefined): Periode {
  return PERIODES.find((p) => p.valeur === brut)?.valeur ?? PERIODE_DEFAUT;
}

// Premier jour inclus de la période (AAAA-MM-JJ) ; undefined pour « tout ».
export function debutPeriode(periode: Periode, maintenant = new Date()): string | undefined {
  const d = new Date(maintenant);
  if (periode === "30j") d.setDate(d.getDate() - 30);
  else if (periode === "3m") d.setMonth(d.getMonth() - 3);
  else if (periode === "12m") d.setFullYear(d.getFullYear() - 1);
  else return undefined;
  return d.toISOString().slice(0, 10);
}
