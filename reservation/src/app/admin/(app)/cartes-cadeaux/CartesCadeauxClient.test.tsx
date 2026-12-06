import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CartesCadeauxClient, { type CarteItem } from "./CartesCadeauxClient";

// Les actions sont testées contre la base ailleurs : ici, seule la modale.
vi.mock("@/lib/actions/cartes-cadeaux-admin", () => ({
  creerReservationDepuisCarte: vi.fn(),
  listerCreneauxPourCarte: vi.fn(),
  marquerCarteRemboursee: vi.fn(),
  prolongerCarte: vi.fn(),
  renvoyerEmailCarte: vi.fn(),
  vendreCarteAuSalon: vi.fn(),
}));

afterEach(cleanup);

function carte(etat: CarteItem["etat"]): CarteItem {
  return {
    id: "c1",
    numero: "STG-7K4P",
    soin: "Head spa",
    prix: "65 €",
    beneficiaire: "Léa Durand",
    offertPar: "Paul",
    acheteur: "Paul Durand",
    acheteurEmail: "paul@exemple.fr",
    acheteurTelephone: "",
    valableJusquAu: "2027-06-06",
    finValidite: "6 juin 2027",
    venduLe: "6 décembre 2026",
    origine: "salon",
    etat,
  };
}

async function ouvrirDetail(etat: CarteItem["etat"]) {
  render(<CartesCadeauxClient cartes={[carte(etat)]} soins={[]} />);
  // La carte apparaît dans la liste mobile et dans le tableau : on ouvre la première.
  await userEvent.click(screen.getAllByRole("button", { name: /STG-7K4P|Voir|Détail/i })[0]);
}

describe("modale d'une carte", () => {
  it("carte valide : « Créer la réservation » est le bouton principal, le PDF est secondaire", async () => {
    await ouvrirDetail("valide");
    const creer = screen.getByRole("button", { name: "Créer la réservation" });
    const pdf = screen.getByRole("link", { name: "Télécharger le PDF" });

    expect(creer.className).toContain("bg-sunflower");
    expect(pdf.className).not.toContain("bg-sunflower");
    expect(pdf.className).toContain("bg-coffee/[0.07]");
    expect(within(pdf.parentElement!).getByRole("button", { name: "Fermer" }).className).toContain(
      "bg-coffee/[0.07]",
    );
  });

  it("carte utilisée : pas de réservation possible, le PDF reste le bouton principal", async () => {
    await ouvrirDetail("utilisee");
    expect(screen.queryByRole("button", { name: "Créer la réservation" })).toBeNull();
    expect(screen.getByRole("link", { name: "Télécharger le PDF" }).className).toContain("bg-sunflower");
  });
});
