import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NouvelleReservation, { type GroupeSoins } from "./NouvelleReservation";

// Les actions sont testées contre la base (nouvelle-reservation.integration.test.ts) :
// ici, l'enchaînement de la modale seulement.
vi.mock("@/lib/actions/reservations-admin", () => ({
  listerCreneauxPourNouvelleReservation: vi.fn(),
  creerReservationAdmin: vi.fn(),
}));
const { listerCreneauxPourNouvelleReservation, creerReservationAdmin } = await import(
  "@/lib/actions/reservations-admin"
);

const GROUPES: GroupeSoins[] = [
  {
    id: "c-soins",
    categorie: "Soins du cuir chevelu",
    soins: [
      {
        id: "p-diag",
        nom: "Diagnostic",
        tarif: "1 h · 40 €",
        variantes: [],
        questions: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            libelle: "Longueur de vos cheveux",
            type: "choix_unique",
            choix: ["Courts", "Longs"],
            obligatoire: true,
          },
          {
            id: "00000000-0000-4000-8000-000000000002",
            libelle: "Première visite ?",
            type: "oui_non",
            choix: [],
            obligatoire: false,
          },
        ],
      },
    ],
  },
  {
    id: "c-coiffage",
    categorie: "Coiffage",
    soins: [
      {
        id: "p-coif",
        nom: "Coiffage",
        tarif: "",
        variantes: [
          { id: "v-tresses", nom: "Tresses", tarif: "1 h 30 · 60 €" },
          { id: "v-chignon", nom: "Chignon", tarif: "1 h · 40 €" },
        ],
        questions: [],
      },
    ],
  },
];

const onClose = vi.fn();

beforeEach(() => {
  vi.mocked(listerCreneauxPourNouvelleReservation).mockReset();
  vi.mocked(listerCreneauxPourNouvelleReservation).mockResolvedValue({ heures: ["10:00", "11:30"] });
  vi.mocked(creerReservationAdmin).mockReset();
  vi.mocked(creerReservationAdmin).mockResolvedValue({});
});
afterEach(cleanup);

function rendu() {
  render(<NouvelleReservation groupes={GROUPES} onClose={onClose} />);
}

const jour = () => screen.getByLabelText("Jour") as HTMLInputElement;

async function choisirJour(valeur: string) {
  await userEvent.clear(jour());
  await userEvent.type(jour(), valeur);
}

describe("Nouvelle réservation", () => {
  it("le jour attend un soin complet ; avec Variantes, il faut la Variante", async () => {
    rendu();
    expect(jour().disabled).toBe(true);

    await userEvent.selectOptions(screen.getByLabelText("Soin"), "p-coif");
    expect(jour().disabled).toBe(true);
    await userEvent.selectOptions(screen.getByLabelText("Variante"), "v-tresses");
    expect(jour().disabled).toBe(false);

    await choisirJour("2096-06-05");
    expect(listerCreneauxPourNouvelleReservation).toHaveBeenLastCalledWith(
      "p-coif",
      "v-tresses",
      "2096-06-05",
    );
    expect(await screen.findByRole("button", { name: "11:30" })).toBeTruthy();
  });

  it("crée sans email avec un téléphone, et rappelle de prévenir par téléphone", async () => {
    rendu();
    await userEvent.selectOptions(screen.getByLabelText("Soin"), "p-diag");
    await choisirJour("2096-06-05");
    await userEvent.click(await screen.findByRole("button", { name: "10:00" }));
    await userEvent.type(screen.getByLabelText("Nom du client"), "Mariam Coulibaly");
    await userEvent.type(screen.getByLabelText("Téléphone"), "06 33 81 29 54");
    await userEvent.click(screen.getByRole("button", { name: "Créer la réservation" }));

    expect(creerReservationAdmin).toHaveBeenCalledWith({
      prestationId: "p-diag",
      varianteId: null,
      jour: "2096-06-05",
      heure: "10:00",
      nom: "Mariam Coulibaly",
      email: "",
      telephone: "06 33 81 29 54",
      reponses: {},
      code: undefined,
      forcerCode: false,
    });
    expect((await screen.findByRole("status")).textContent).toMatch(/prévenir le client par téléphone/);
  });

  it("le questionnaire du soin reste facultatif ; les réponses données partent avec la réservation", async () => {
    rendu();
    await userEvent.selectOptions(screen.getByLabelText("Soin"), "p-diag");
    expect(screen.getByText(/aucune information de santé/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Oui" }));
    await choisirJour("2096-06-05");
    await userEvent.click(await screen.findByRole("button", { name: "10:00" }));
    await userEvent.type(screen.getByLabelText("Nom du client"), "Mariam Coulibaly");
    await userEvent.type(screen.getByLabelText("Téléphone"), "06 33 81 29 54");
    await userEvent.click(screen.getByRole("button", { name: "Créer la réservation" }));

    expect(creerReservationAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ reponses: { "00000000-0000-4000-8000-000000000002": true } }),
    );
  });

  it("bloque sans email ni téléphone, sans appeler le serveur", async () => {
    rendu();
    await userEvent.selectOptions(screen.getByLabelText("Soin"), "p-diag");
    await choisirJour("2096-06-05");
    await userEvent.click(await screen.findByRole("button", { name: "10:00" }));
    await userEvent.type(screen.getByLabelText("Nom du client"), "Mariam");
    await userEvent.click(screen.getByRole("button", { name: "Créer la réservation" }));

    expect(screen.getByRole("alert").textContent).toMatch(/email ou un téléphone/);
    expect(creerReservationAdmin).not.toHaveBeenCalled();
  });

  it("sur conflit : message, Créneaux rechargés, saisie gardée", async () => {
    vi.mocked(creerReservationAdmin).mockResolvedValue({ conflit: true });
    rendu();
    await userEvent.selectOptions(screen.getByLabelText("Soin"), "p-diag");
    await choisirJour("2096-06-05");
    await userEvent.click(await screen.findByRole("button", { name: "10:00" }));
    await userEvent.type(screen.getByLabelText("Nom du client"), "Mariam");
    await userEvent.type(screen.getByLabelText("Email"), "mariam@test.fr");

    vi.mocked(listerCreneauxPourNouvelleReservation).mockResolvedValue({ heures: ["11:30"] });
    await userEvent.click(screen.getByRole("button", { name: "Créer la réservation" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/vient d'être réservé/);
    expect(await screen.findByRole("button", { name: "11:30" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "10:00" })).toBeNull();
    expect((screen.getByLabelText("Nom du client") as HTMLInputElement).value).toBe("Mariam");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("mariam@test.fr");
  });
});
