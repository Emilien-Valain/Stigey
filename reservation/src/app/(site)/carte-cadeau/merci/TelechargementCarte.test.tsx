import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/actions/cartes-cadeaux-publiques", () => ({
  statutCarteDeLaSession: vi.fn(),
}));
import { statutCarteDeLaSession } from "@/lib/actions/cartes-cadeaux-publiques";
import { CLE_BROUILLON_CARTE } from "@/lib/carte-cadeau/brouillon";
import TelechargementCarte from "./TelechargementCarte";

const statut = vi.mocked(statutCarteDeLaSession);
const SESSION = "cs_test_abcdefghijklmnop";

beforeEach(() => {
  statut.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("TelechargementCarte", () => {
  it("propose le PDF de la carte prête et efface le brouillon du formulaire", () => {
    window.sessionStorage.setItem(CLE_BROUILLON_CARTE, "{}");
    render(<TelechargementCarte sessionId={SESSION} statutInitial="prete" />);
    expect(screen.getByRole("link", { name: "Télécharger la carte (PDF)" })).toHaveAttribute(
      "href",
      `/carte-cadeau/merci/pdf?session_id=${SESSION}`,
    );
    expect(window.sessionStorage.getItem(CLE_BROUILLON_CARTE)).toBeNull();
  });

  it("attend la carte en préparation puis propose le PDF", async () => {
    statut.mockResolvedValueOnce("en_preparation").mockResolvedValue("prete");
    render(<TelechargementCarte sessionId={SESSION} statutInitial="en_preparation" intervalleMs={5} />);
    expect(screen.getByText("Carte en préparation…")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Télécharger la carte (PDF)" })).toBeInTheDocument();
    expect(statut).toHaveBeenCalledWith(SESSION);
  });

  it("abandonne après 15 essais : la carte arrive par e-mail", async () => {
    statut.mockResolvedValue("en_preparation");
    render(<TelechargementCarte sessionId={SESSION} statutInitial="en_preparation" intervalleMs={5} />);
    await waitFor(() => expect(screen.queryByText("Carte en préparation…")).not.toBeInTheDocument());
    expect(statut).toHaveBeenCalledTimes(15);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("n'affiche rien sans session valide", () => {
    render(<TelechargementCarte sessionId={null} statutInitial="indisponible" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("Carte en préparation…")).not.toBeInTheDocument();
  });
});
