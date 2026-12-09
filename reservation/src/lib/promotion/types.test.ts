import { describe, expect, it } from "vitest";
import { prixReduitCentimes } from "./types";

describe("prixReduitCentimes", () => {
  it("arrondit à l'euro inférieur (45 € à -15 % → 38 €)", () => {
    expect(prixReduitCentimes(4500, 15)).toBe(3800);
  });

  it("garde un prix rond quand le calcul tombe juste", () => {
    expect(prixReduitCentimes(4000, 20)).toBe(3200);
    expect(prixReduitCentimes(7000, 20)).toBe(5600);
  });

  it("arrondit aussi un tarif en centimes", () => {
    expect(prixReduitCentimes(3999, 1)).toBe(3900);
    expect(prixReduitCentimes(12000, 33)).toBe(8000);
  });

  it("peut descendre à 0 € pour un tout petit prix", () => {
    expect(prixReduitCentimes(100, 90)).toBe(0);
    expect(prixReduitCentimes(50, 7)).toBe(0);
  });
});
