// Génération de la bande de jours du tunnel de réservation (étape 2) et
// formatage de date en français. Pure UI/calendrier — la disponibilité réelle
// (Disponibilité récurrente, Indisponibilités, Réservations) vit dans
// src/lib/creneaux.ts.

export type Jour = { date: Date; dow: string; num: string; mois: string };

const JOURS_COURTS = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
const MOIS_COURTS = [
  "Jan",
  "Fév",
  "Mar",
  "Avr",
  "Mai",
  "Juin",
  "Juil",
  "Aoû",
  "Sep",
  "Oct",
  "Nov",
  "Déc",
];

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Ouverture du calendrier (voir supabase/migrations/0014) : réservable
// jusqu'à la fin du mois (mois en cours + N). Le serveur refuse au-delà.
export function finOuverture(ouvertureMois: number, aujourdhui = new Date()): Date {
  return new Date(aujourdhui.getFullYear(), aujourdhui.getMonth() + ouvertureMois + 1, 0);
}

export const MOIS_LONGS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

export type Mois = { annee: number; mois: number; label: string };

// Mois proposés à la cliente : de celui de demain (premier jour réservable)
// à celui de la fin d'ouverture.
export function moisOuverts(fin: Date, aujourdhui = new Date()): Mois[] {
  const out: Mois[] = [];
  const d = new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate() + 1);
  d.setDate(1);
  while (d <= fin) {
    out.push({ annee: d.getFullYear(), mois: d.getMonth(), label: MOIS_COURTS[d.getMonth()] });
    d.setMonth(d.getMonth() + 1);
  }
  return out;
}

export type JourGrille = Jour & { reservable: boolean };

// Les jours du mois, chacun réservable ou non : à partir de demain, jusqu'à
// la fin d'ouverture, un jour de la semaine ouvert, hors jour bloqué en entier.
// `joursBloques` : dates ISO des Indisponibilités sur la journée entière.
export function joursDuMois(
  annee: number,
  mois: number,
  params: {
    joursOuvertsSemaine: number[];
    joursBloques: Set<string>;
    fin: Date;
    aujourdhui?: Date;
  },
): JourGrille[] {
  const a = params.aujourdhui ?? new Date();
  const demain = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 1);
  const out: JourGrille[] = [];
  for (let d = new Date(annee, mois, 1); d.getMonth() === mois; d.setDate(d.getDate() + 1)) {
    out.push({
      date: new Date(d.getTime()),
      dow: JOURS_COURTS[d.getDay()],
      num: String(d.getDate()),
      mois: MOIS_COURTS[mois],
      reservable:
        d >= demain &&
        d <= params.fin &&
        params.joursOuvertsSemaine.includes(d.getDay()) &&
        !params.joursBloques.has(toISODate(d)),
    });
  }
  return out;
}

// "2026-09-02" -> "Mer 2 sept" (utilisé dans les listes admin, plus compact
// que jourLabel()).
export function jourCourtLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return `${JOURS_COURTS[date.getDay()]} ${d} ${MOIS_COURTS[m - 1].toLowerCase()}`;
}

export function jourLabel(date: Date): string {
  const jourComplet = [
    "dimanche",
    "lundi",
    "mardi",
    "mercredi",
    "jeudi",
    "vendredi",
    "samedi",
  ][date.getDay()];
  const moisComplet = MOIS_LONGS[date.getMonth()];
  return `${jourComplet.charAt(0).toUpperCase()}${jourComplet.slice(1)} ${date.getDate()} ${moisComplet}`;
}
