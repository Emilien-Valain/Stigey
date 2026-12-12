import { describe, expect, it } from "vitest";
import { finOuverture, joursDuMois, moisOuverts, toISODate } from "./calendrier";

const AUJOURDHUI = new Date(2026, 11, 12); // samedi 12 décembre 2026

describe("Ouverture du calendrier", () => {
  it("finit le dernier jour du mois (mois en cours + N)", () => {
    expect(toISODate(finOuverture(3, AUJOURDHUI))).toBe("2027-03-31");
    expect(toISODate(finOuverture(2, AUJOURDHUI))).toBe("2027-02-28");
    expect(toISODate(finOuverture(1, new Date(2026, 11, 31)))).toBe("2027-01-31");
  });

  it("propose les mois de celui de demain à celui de la fin", () => {
    const fin = finOuverture(3, AUJOURDHUI);
    expect(moisOuverts(fin, AUJOURDHUI).map((m) => m.label)).toEqual(["Déc", "Jan", "Fév", "Mar"]);
    // Le 31 décembre, demain est en janvier : décembre n'est plus proposé.
    const fin31 = finOuverture(1, new Date(2026, 11, 31));
    expect(moisOuverts(fin31, new Date(2026, 11, 31)).map((m) => m.label)).toEqual(["Jan"]);
  });

  it("grise passé, aujourd'hui, jours fermés, jours bloqués et au-delà de la fin", () => {
    const jours = joursDuMois(2026, 11, {
      joursOuvertsSemaine: [1, 2, 3, 4, 5], // lundi → vendredi
      joursBloques: new Set(["2026-12-15"]),
      fin: new Date(2026, 11, 20),
      aujourdhui: AUJOURDHUI,
    });
    const reservables = jours.filter((j) => j.reservable).map((j) => toISODate(j.date));
    expect(reservables).toEqual(["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(jours).toHaveLength(31);
  });
});
