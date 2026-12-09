import { describe, expect, it } from "vitest";
import { statutPromotion } from "./statut";

const promo = { debut: "2027-01-01", fin: "2027-01-31" };

describe("statutPromotion", () => {
  it("à venir la veille du début", () => {
    expect(statutPromotion(promo, "2026-12-31")).toBe("a_venir");
  });

  it("en cours du premier au dernier jour inclus", () => {
    expect(statutPromotion(promo, "2027-01-01")).toBe("en_cours");
    expect(statutPromotion(promo, "2027-01-15")).toBe("en_cours");
    expect(statutPromotion(promo, "2027-01-31")).toBe("en_cours");
  });

  it("terminée le lendemain de la fin", () => {
    expect(statutPromotion(promo, "2027-02-01")).toBe("terminee");
  });

  it("une promotion d'un seul jour est en cours ce jour-là", () => {
    expect(statutPromotion({ debut: "2027-05-30", fin: "2027-05-30" }, "2027-05-30")).toBe(
      "en_cours",
    );
  });
});
