import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  enregistrerPromotion,
  supprimerPromotion,
  terminerPromotion,
} from "@/lib/actions/promotions-admin";
import PromotionsClient, { type GroupeSoins, type PromotionItem } from "./PromotionsClient";

// Les actions sont testées contre la base ailleurs : ici, seul l'écran.
vi.mock("@/lib/actions/promotions-admin", () => ({
  enregistrerPromotion: vi.fn(async () => ({})),
  supprimerPromotion: vi.fn(async () => ({})),
  terminerPromotion: vi.fn(async () => ({})),
}));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const groupes: GroupeSoins[] = [
  {
    id: "cat1",
    nom: "Cuir chevelu",
    soins: [
      { id: "p1", nom: "Diagnostic" },
      { id: "p2", nom: "Head spa" },
    ],
  },
  { id: "cat2", nom: "Visage", soins: [{ id: "p3", nom: "Soin éclat" }] },
];

function promo(surcharges: Partial<PromotionItem> = {}): PromotionItem {
  return {
    id: "promo1",
    nom: "Offre de janvier",
    nomPublic: false,
    pourcentage: 20,
    debut: "2027-01-01",
    fin: "2027-01-31",
    prestationIds: ["p1"],
    soins: ["Diagnostic"],
    periode: "Du 1 janvier 2027 au 31 janvier 2027",
    statut: "en_cours",
    nbReservations: 0,
    nbCartes: 0,
    code: null,
    plafond: null,
    uneFoisParClient: true,
    utilisations: 0,
    ...surcharges,
  };
}

function afficher(promotions: PromotionItem[]) {
  render(<PromotionsClient promotions={promotions} groupes={groupes} aujourdhui="2027-01-10" />);
}

describe("liste des promotions", () => {
  it("montre nom, réduction, période, soins, statut et usages", () => {
    afficher([promo({ nbReservations: 3, nbCartes: 1 })]);
    const carte = screen.getByRole("article", { name: "Offre de janvier" });
    expect(within(carte).getByText("-20 %")).toBeTruthy();
    expect(within(carte).getByText("Du 1 janvier 2027 au 31 janvier 2027")).toBeTruthy();
    expect(within(carte).getByText("Diagnostic")).toBeTruthy();
    expect(within(carte).getByText("En cours")).toBeTruthy();
    expect(within(carte).getByText("3 réservations · 1 carte cadeau")).toBeTruthy();
  });

  it("en cours et jamais utilisée : Modifier, Terminer maintenant et Supprimer", () => {
    afficher([promo()]);
    expect(screen.getByRole("button", { name: "Modifier Offre de janvier" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Terminer Offre de janvier maintenant" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Supprimer Offre de janvier" })).toBeTruthy();
    expect(screen.getByText("Pas encore utilisée")).toBeTruthy();
  });

  it("utilisée : pas de suppression possible", () => {
    afficher([promo({ nbCartes: 2 })]);
    expect(screen.queryByRole("button", { name: "Supprimer Offre de janvier" })).toBeNull();
    expect(screen.getByText("2 cartes cadeaux")).toBeTruthy();
  });

  it("à venir ou terminée : pas de « Terminer maintenant »", () => {
    afficher([
      promo({ id: "a", nom: "Fête des mères", statut: "a_venir" }),
      promo({ id: "b", nom: "Offre passée", statut: "terminee" }),
    ]);
    expect(screen.getByText("À venir")).toBeTruthy();
    expect(screen.getByText("Terminée")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Terminer/ })).toBeNull();
  });

  it("Terminer maintenant passe par une confirmation", async () => {
    afficher([promo()]);
    await userEvent.click(screen.getByRole("button", { name: "Terminer Offre de janvier maintenant" }));
    await userEvent.click(screen.getByRole("button", { name: "Terminer maintenant" }));
    expect(terminerPromotion).toHaveBeenCalledWith("promo1");
  });

  it("affiche l'erreur de la suppression", async () => {
    vi.mocked(supprimerPromotion).mockResolvedValueOnce({ error: "Refusé par la base." });
    afficher([promo()]);
    await userEvent.click(screen.getByRole("button", { name: "Supprimer Offre de janvier" }));
    await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(screen.getByRole("alert").textContent).toBe("Refusé par la base.");
  });
});

describe("formulaire", () => {
  it("nouvelle promotion : nom masqué par défaut, soins cochés par catégorie", async () => {
    afficher([]);
    await userEvent.click(screen.getByRole("button", { name: "Nouvelle promotion" }));

    const nomPublic = screen.getByRole("checkbox", { name: "Afficher le nom sur le site" });
    expect((nomPublic as HTMLInputElement).checked).toBe(false);

    await userEvent.type(screen.getByLabelText("Nom"), "  Offre de janvier ");
    await userEvent.clear(screen.getByLabelText("Réduction (%)"));
    await userEvent.type(screen.getByLabelText("Réduction (%)"), "15");
    await userEvent.type(screen.getByLabelText("Fin (incluse)"), "2027-01-31");
    await userEvent.click(screen.getByRole("checkbox", { name: "Toute la catégorie Cuir chevelu" }));
    expect((screen.getByRole("checkbox", { name: "Head spa" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Soin éclat" }) as HTMLInputElement).checked).toBe(
      false,
    );
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(enregistrerPromotion).toHaveBeenCalledWith({
      nom: "Offre de janvier",
      nomPublic: false,
      pourcentage: 15,
      debut: "2027-01-10",
      fin: "2027-01-31",
      prestationIds: ["p1", "p2"],
      code: null,
      plafond: null,
      uneFoisParClient: true,
    });
  });

  it("décocher un soin décoche « toute la catégorie »", async () => {
    afficher([]);
    await userEvent.click(screen.getByRole("button", { name: "Nouvelle promotion" }));
    const categorie = screen.getByRole("checkbox", { name: "Toute la catégorie Cuir chevelu" });
    await userEvent.click(categorie);
    expect((categorie as HTMLInputElement).checked).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: "Diagnostic" }));
    expect((categorie as HTMLInputElement).checked).toBe(false);
  });

  it("modifier : reprend la promotion, sans les soins qui ne sont plus proposés", async () => {
    afficher([promo({ prestationIds: ["p1", "inactif"], nomPublic: true })]);
    await userEvent.click(screen.getByRole("button", { name: "Modifier Offre de janvier" }));
    expect((screen.getByLabelText("Nom") as HTMLInputElement).value).toBe("Offre de janvier");
    expect((screen.getByRole("checkbox", { name: "Diagnostic" }) as HTMLInputElement).checked).toBe(
      true,
    );
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(enregistrerPromotion).toHaveBeenCalledWith(
      expect.objectContaining({ id: "promo1", nomPublic: true, prestationIds: ["p1"] }),
    );
  });

  it("sans soin coché : message, rien n'est envoyé", async () => {
    afficher([]);
    await userEvent.click(screen.getByRole("button", { name: "Nouvelle promotion" }));
    await userEvent.type(screen.getByLabelText("Nom"), "Offre");
    await userEvent.type(screen.getByLabelText("Fin (incluse)"), "2027-01-31");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("alert").textContent).toBe("Choisissez au moins un soin.");
    expect(enregistrerPromotion).not.toHaveBeenCalled();
  });

  it("affiche le message de chevauchement renvoyé par l'action", async () => {
    vi.mocked(enregistrerPromotion).mockResolvedValueOnce({
      error: "Le soin « Diagnostic » est déjà dans la promotion « Soldes » à ces dates.",
    });
    afficher([promo()]);
    await userEvent.click(screen.getByRole("button", { name: "Modifier Offre de janvier" }));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByRole("alert").textContent).toContain("Soldes");
    expect(screen.getByText("Modifier la promotion")).toBeTruthy();
  });
});

describe("code promo (ADR-0016)", () => {
  it("carte : code, compteur, une fois par client, lien à copier", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    afficher([promo({ code: "NOEL20", plafond: 20, utilisations: 12 })]);
    const carte = screen.getByRole("article", { name: "Offre de janvier" });
    expect(carte.textContent).toContain("Code NOEL20 · 12 / 20 utilisations");
    expect(carte.textContent).toContain("une fois par client");

    await userEvent.click(screen.getByRole("button", { name: "Copier le lien du code NOEL20" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/reservation?code=NOEL20`);
    expect(screen.getByRole("button", { name: "Copier le lien du code NOEL20" }).textContent).toBe("Lien copié");
  });

  it("formulaire : code en majuscules, plafond, case décochée ; pas de nom public", async () => {
    afficher([]);
    await userEvent.click(screen.getByRole("button", { name: "Nouvelle promotion" }));
    await userEvent.type(screen.getByLabelText("Nom"), "Instagram");
    await userEvent.type(screen.getByLabelText("Code promo (facultatif)"), "insta 10");
    expect(screen.queryByText("Afficher le nom sur le site")).toBeNull();
    await userEvent.type(screen.getByLabelText("Nombre d'utilisations (vide = illimité)"), "50");
    await userEvent.click(screen.getByLabelText("Une fois par client (même email ou même téléphone)"));
    await userEvent.type(screen.getByLabelText("Fin (incluse)"), "2027-01-31");
    await userEvent.click(screen.getByRole("checkbox", { name: "Diagnostic" }));
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(enregistrerPromotion).toHaveBeenCalledWith(
      expect.objectContaining({ code: "INSTA10", plafond: 50, uneFoisParClient: false, nomPublic: false }),
    );
  });

  it("code déjà utilisé : champ verrouillé", async () => {
    afficher([promo({ code: "NOEL20", nbReservations: 1 })]);
    await userEvent.click(screen.getByRole("button", { name: "Modifier Offre de janvier" }));
    expect((screen.getByLabelText("Code promo (facultatif)") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Ce code a déjà servi : il ne peut plus changer.")).toBeTruthy();
  });
});
