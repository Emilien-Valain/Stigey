import { describe, expect, it } from "vitest";
import { prixDuJourLabel, prixFigeLabel } from "./libelle";

describe("prixFigeLabel", () => {
  it("sans promotion : le prix seul", () => {
    expect(prixFigeLabel(4000, null, null)).toBe("40 €");
  });

  it("avec promotion : prix payé, prix initial et nom", () => {
    expect(prixFigeLabel(3200, 4000, "Offre de janvier")).toBe("32 € (au lieu de 40 €, Offre de janvier)");
  });

  it("promotion supprimée depuis : le prix initial sans nom", () => {
    expect(prixFigeLabel(3200, 4000, null)).toBe("32 € (au lieu de 40 €)");
  });
});

describe("prixDuJourLabel", () => {
  it("sans promotion en cours : le tarif", () => {
    expect(prixDuJourLabel(4500, undefined)).toBe("45 €");
  });

  it("promotion en cours : prix réduit arrondi à l'euro inférieur", () => {
    expect(prixDuJourLabel(4500, 15)).toBe("38 € (au lieu de 45 €, -15 %)");
  });
});
