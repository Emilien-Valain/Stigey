import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReservationsClient, { type ReservationItem } from "./ReservationsClient";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
// Les actions sont testées contre la base ailleurs : ici, seuls les filtres.
vi.mock("@/lib/actions/reservations-admin", () => ({
  annulerReservation: vi.fn(),
  listerCreneauxPourReport: vi.fn(),
  reporterReservation: vi.fn(),
}));

beforeEach(() => replace.mockClear());
afterEach(cleanup);

function resa(id: string, champs: Partial<ReservationItem> = {}): ReservationItem {
  return {
    id,
    jourIso: "2026-12-06",
    jour: "Dim 6 déc",
    heure: "16:30",
    nom: "Nadia Ben Salem",
    email: "nadia@mail.fr",
    telephone: "07 61 04 83 22",
    prestation: "Head spa signature",
    prestationBase: "Head spa signature",
    duree: "1 h 15",
    prix: "65 €",
    carteCadeau: "",
    statut: "confirmee",
    statutLabel: "Confirmée",
    actionnable: true,
    ...champs,
  };
}

const AVENIR = [
  resa("a1"),
  resa("a2", {
    nom: "Élodie Martin",
    email: "elodie@mail.fr",
    telephone: "06 11 22 33 44",
    prestation: "Coiffage – Chignon",
    prestationBase: "Coiffage",
    carteCadeau: "Carte cadeau STG-7K4P",
  }),
];
const HISTO = [
  resa("h1", { nom: "Inès Roux", statut: "honoree", statutLabel: "Honorée", actionnable: false }),
  resa("h2", { nom: "Julie Bon", statut: "no_show", statutLabel: "No-show", actionnable: false }),
];

// Chaque réservation apparaît deux fois (cartes mobiles + tableau) : on compte les noms visibles par ligne de tableau.
const noms = () =>
  [...new Set(screen.queryAllByText(/Nadia|Élodie|Inès|Julie/).map((n) => n.textContent))].sort();

function rendu() {
  render(<ReservationsClient avenir={AVENIR} historique={HISTO} periode="3m" />);
}

describe("filtres des réservations", () => {
  it("la recherche trouve un téléphone tapé sans espaces, sans tenir compte des accents", async () => {
    rendu();
    await userEvent.type(screen.getByPlaceholderText(/Nom, email/), "0611");
    expect(noms()).toEqual(["Élodie Martin"]);

    await userEvent.clear(screen.getByPlaceholderText(/Nom, email/));
    await userEvent.type(screen.getByPlaceholderText(/Nom, email/), "elodie");
    expect(noms()).toEqual(["Élodie Martin"]);
  });

  it("prestation et carte cadeau se cumulent, le compteur suit", async () => {
    rendu();
    expect(screen.getByText("2 réservations")).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText("Prestation"), "Head spa signature");
    expect(noms()).toEqual(["Nadia Ben Salem"]);

    await userEvent.click(screen.getByRole("button", { name: "Payée par carte cadeau" }));
    expect(screen.getByText("Aucune réservation ne correspond")).toBeTruthy();
    expect(screen.getByText("0 réservation")).toBeTruthy();
  });

  it("« Effacer les filtres » n'apparaît qu'avec un filtre actif et remet tout à zéro", async () => {
    rendu();
    expect(screen.queryByRole("button", { name: "Effacer les filtres" })).toBeNull();

    await userEvent.type(screen.getByPlaceholderText(/Nom, email/), "STG-7K4P");
    expect(noms()).toEqual(["Élodie Martin"]);

    await userEvent.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(noms()).toEqual(["Nadia Ben Salem", "Élodie Martin"].sort());
    expect(screen.queryByRole("button", { name: "Effacer les filtres" })).toBeNull();
  });

  it("statut et période n'existent que dans l'Historique ; la période passe par l'URL", async () => {
    rendu();
    expect(screen.queryByRole("group", { name: "Filtrer par statut" })).toBeNull();
    expect(screen.queryByLabelText("Période")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Historique" }));
    await userEvent.click(screen.getByRole("button", { name: "No-show" }));
    expect(noms()).toEqual(["Julie Bon"]);
    expect(screen.getByRole("button", { name: "Filtres (1)" })).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText("Période"), "12m");
    expect(replace).toHaveBeenCalledWith("?periode=12m", { scroll: false });
  });

  it("la recherche reste active quand on change d'onglet", async () => {
    rendu();
    await userEvent.type(screen.getByPlaceholderText(/Nom, email/), "ines");
    expect(noms()).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Historique" }));
    expect(screen.getByPlaceholderText<HTMLInputElement>(/Nom, email/).value).toBe("ines");
    expect(noms()).toEqual(["Inès Roux"]);
  });
});
