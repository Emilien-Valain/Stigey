import { describe, expect, it } from "vitest";
import {
  questionnaireComplet,
  reponsesAEnvoyer,
  validerQuestions,
  validerReponses,
  valeurLabel,
  type Question,
} from "./questionnaire";

const ID = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

const QUESTIONS: Question[] = [
  { id: ID, libelle: "Longueur", type: "choix_unique", choix: ["Courts", "Longs"], obligatoire: true },
  { id: ID2, libelle: "Première visite ?", type: "oui_non", choix: [], obligatoire: true },
];

describe("questionnaireComplet", () => {
  it("demande une réponse à chaque question obligatoire ; « Non » compte comme une réponse", () => {
    expect(questionnaireComplet(QUESTIONS, { [ID]: "Longs" })).toBe(false);
    expect(questionnaireComplet(QUESTIONS, { [ID]: "Longs", [ID2]: false })).toBe(true);
    expect(questionnaireComplet(QUESTIONS, { [ID]: "  ", [ID2]: true })).toBe(false);
  });
});

describe("reponsesAEnvoyer", () => {
  it("retire les réponses vides", () => {
    expect(reponsesAEnvoyer({ [ID]: "", [ID2]: false, x: [] })).toEqual({ [ID2]: false });
  });
});

describe("valeurLabel", () => {
  it("affiche oui/non et les choix multiples séparés par des virgules", () => {
    expect(valeurLabel(true)).toBe("Oui");
    expect(valeurLabel(false)).toBe("Non");
    expect(valeurLabel(["Instagram", "Google"])).toBe("Instagram, Google");
  });
});

describe("validerReponses", () => {
  it("accepte l'absence de réponses", () => {
    expect(validerReponses(undefined)).toEqual({ ok: true, valeur: {} });
  });

  it("refuse une clé qui n'est pas un id, un type inattendu ou un texte trop long", () => {
    expect(validerReponses({ abc: "x" }).ok).toBe(false);
    expect(validerReponses({ [ID]: 3 }).ok).toBe(false);
    expect(validerReponses({ [ID]: "x".repeat(201) }).ok).toBe(false);
    expect(validerReponses([]).ok).toBe(false);
  });
});

describe("validerQuestions", () => {
  it("nettoie libellés et réponses possibles, vide les choix d'une question sans choix", () => {
    const r = validerQuestions([
      { libelle: " Longueur ", type: "choix_unique", choix: ["Courts", "", " Longs "], obligatoire: true },
      { libelle: "Prénom d'usage", type: "texte", choix: ["ignoré"], obligatoire: false },
    ]);
    expect(r).toEqual({
      ok: true,
      valeur: [
        { libelle: "Longueur", type: "choix_unique", choix: ["Courts", "Longs"], obligatoire: true },
        { libelle: "Prénom d'usage", type: "texte", choix: [], obligatoire: false },
      ],
    });
  });

  it("explique ce qui manque", () => {
    expect(validerQuestions([{ libelle: "", type: "texte", obligatoire: false }])).toMatchObject({
      ok: false,
      erreur: expect.stringContaining("libellé"),
    });
    expect(
      validerQuestions([{ libelle: "Longueur", type: "choix_unique", choix: ["Courts"], obligatoire: false }]),
    ).toMatchObject({ ok: false, erreur: expect.stringContaining("entre 2 et 20") });
    expect(
      validerQuestions([
        { libelle: "Longueur", type: "choix_multiple", choix: ["Courts", "Courts"], obligatoire: false },
      ]),
    ).toMatchObject({ ok: false, erreur: expect.stringContaining("identiques") });
    expect(validerQuestions([{ libelle: "X", type: "fichier", obligatoire: false }]).ok).toBe(false);
  });
});
