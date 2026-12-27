import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReservationsClient, { type ReservationItem } from "./ReservationsClient";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh: vi.fn() }) }));
// Les actions sont testées contre la base ailleurs : ici, l'interface seule.
vi.mock("@/lib/actions/reservations-admin", () => ({
  annulerReservation: vi.fn(),
  listerCreneauxPourReport: vi.fn(),
  reporterReservation: vi.fn(),
  listerCreneauxPourNouvelleReservation: vi.fn(),
  creerReservationAdmin: vi.fn(),
  listerReponsesPrecedentes: vi.fn(async () => ({ reservations: [] })),
}));
vi.mock("@/lib/actions/emails-non-delivres-admin", () => ({
  marquerEmailTraite: vi.fn(async () => ({})),
  renvoyerEmailNonDelivre: vi.fn(async () => ({})),
}));
import { annulerReservation, listerReponsesPrecedentes } from "@/lib/actions/reservations-admin";
import { renvoyerEmailNonDelivre } from "@/lib/actions/emails-non-delivres-admin";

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
    origine: "site",
    prestation: "Head spa signature",
    prestationBase: "Head spa signature",
    duree: "1 h 15",
    prix: "65 €",
    promotionId: "",
    promotion: "",
    carteCadeau: "",
    statut: "confirmee",
    statutLabel: "Confirmée",
    actionnable: true,
    reponses: [],
    emailsNonDelivres: [],
    ...champs,
  };
}

const AVENIR = [
  resa("a1"),
  resa("a2", {
    nom: "Élodie Martin",
    telephone: "06 11 22 33 44",
    prestation: "Coiffage – Chignon",
    prestationBase: "Coiffage",
    carteCadeau: "Carte cadeau STG-7K4P",
    origine: "salon",
    email: "",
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
  render(<ReservationsClient avenir={AVENIR} historique={HISTO} periode="3m" groupes={[]} />);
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

// ADR-0012 : Réservation saisie par la praticienne sans email.
describe("réservation sans email et origine", () => {
  it("affiche « Sans email » et garde le lien tel:, sans lien mailto vide", async () => {
    rendu();
    expect(screen.getAllByText("Sans email").length).toBeGreaterThan(0);
    const liens = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(liens).toContain("tel:06 11 22 33 44");
    expect(liens).not.toContain("mailto:");
  });

  it("le détail invite à prévenir par téléphone et donne l'origine", async () => {
    rendu();
    const lignes = screen.getAllByText("Élodie Martin");
    const carte = lignes[0].closest("div.rounded-2xl") as HTMLElement;
    await userEvent.click(within(carte).getByRole("button", { name: "Détail" }));
    const email = screen.getByText("Sans email : à prévenir par téléphone");
    // Lignes du détail : la ligne Email et la ligne Origine sont sœurs.
    const detail = email.parentElement!.parentElement as HTMLElement;
    expect(within(detail).getByText("Salon")).toBeTruthy();
  });

  it("le filtre Origine se cumule aux autres et compte comme filtre actif", async () => {
    rendu();
    await userEvent.selectOptions(screen.getByLabelText("Origine"), "salon");
    expect(noms()).toEqual(["Élodie Martin"]);
    await userEvent.selectOptions(screen.getByLabelText("Origine"), "site");
    expect(noms()).toEqual(["Nadia Ben Salem"]);
    await userEvent.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(noms()).toEqual(["Nadia Ben Salem", "Élodie Martin"].sort());
  });
});

// ADR-0013 : prix figé avec la promotion, filtre par promotion.
describe("promotions", () => {
  const JANVIER = { promotionId: "promo-janvier", promotion: "Offre de janvier" };
  const AVEC_PROMO = [
    resa("p1", { ...JANVIER, prix: "32 € (au lieu de 40 €, Offre de janvier)" }),
    resa("p2", { nom: "Élodie Martin", promotionId: "promo-fete", promotion: "Fête des mères" }),
  ];
  const HISTO_PROMO = [resa("p3", { nom: "Inès Roux", ...JANVIER, statut: "honoree", actionnable: false })];

  function renduPromo(avenir = AVEC_PROMO) {
    render(<ReservationsClient avenir={avenir} historique={HISTO_PROMO} periode="3m" groupes={[]} />);
  }

  it("pas de filtre Promotion quand aucune réservation n'en a", () => {
    rendu();
    expect(screen.queryByLabelText("Promotion")).toBeNull();
  });

  it("le filtre Promotion liste les promotions des réservations et filtre", async () => {
    renduPromo();
    const options = within(screen.getByLabelText("Promotion"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Toutes les promotions", "Fête des mères", "Offre de janvier"]);

    await userEvent.selectOptions(screen.getByLabelText("Promotion"), "promo-janvier");
    expect(noms()).toEqual(["Nadia Ben Salem"]);
    expect(screen.getByRole("button", { name: "Filtres (1)" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Historique" }));
    expect(noms()).toEqual(["Inès Roux"]);

    await userEvent.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    expect(screen.getByLabelText<HTMLSelectElement>("Promotion").value).toBe("");
  });

  it("le détail affiche le prix réduit, le prix initial et la promotion", async () => {
    renduPromo();
    const carte = screen.getAllByText("Nadia Ben Salem")[0].closest("div.rounded-2xl") as HTMLElement;
    await userEvent.click(within(carte).getByRole("button", { name: "Détail" }));
    expect(screen.getByText("32 € (au lieu de 40 €, Offre de janvier)")).toBeTruthy();
  });
});

describe("questionnaire dans le détail", () => {
  it("affiche les réponses du soin et celles des réservations précédentes du même email", async () => {
    vi.mocked(listerReponsesPrecedentes).mockResolvedValueOnce({
      reservations: [
        {
          id: "ancienne",
          jour: "2026-10-02",
          prestation: "Diagnostic",
          reponses: [{ question: "Première visite ?", type: "oui_non", valeur: true }],
        },
      ],
    });
    render(
      <ReservationsClient
        avenir={[
          resa("q1", {
            reponses: [
              { question: "Longueur de vos cheveux", type: "choix_unique", valeur: "Longs" },
              { question: "Comment nous avez-vous connus ?", type: "choix_multiple", valeur: ["Instagram", "Google"] },
            ],
          }),
        ]}
        historique={[]}
        periode="3m"
        groupes={[]}
      />,
    );
    expect(screen.getAllByText("Questionnaire rempli").length).toBeGreaterThan(0);
    const carte = screen.getAllByText("Nadia Ben Salem")[0].closest("div.rounded-2xl") as HTMLElement;
    await userEvent.click(within(carte).getByRole("button", { name: "Détail" }));

    const questionnaire = screen.getByRole("region", { name: "Questionnaire" });
    expect(within(questionnaire).getByText("Longs")).toBeTruthy();
    expect(within(questionnaire).getByText("Instagram, Google")).toBeTruthy();

    const precedentes = await screen.findByRole("region", { name: "Réponses précédentes" });
    expect(within(precedentes).getByText(/Diagnostic/)).toBeTruthy();
    expect(within(precedentes).getByText("Oui")).toBeTruthy();
    expect(listerReponsesPrecedentes).toHaveBeenCalledWith("q1");
  });
});

describe("annulation", () => {
  it("le bouton se bloque pendant l'envoi : plusieurs clics, une seule annulation", async () => {
    let terminer = () => {};
    vi.mocked(annulerReservation).mockReturnValueOnce(new Promise<void>((r) => (terminer = r)));
    rendu();
    await userEvent.click(screen.getAllByRole("button", { name: "Annuler" })[0]);
    await userEvent.click(screen.getByRole("button", { name: "Confirmer l'annulation" }));
    const bouton = screen.getByRole<HTMLButtonElement>("button", { name: "Annulation…" });
    expect(bouton.disabled).toBe(true);
    await userEvent.click(bouton);
    expect(annulerReservation).toHaveBeenCalledTimes(1);

    terminer();
    await waitFor(() => expect(screen.queryByText("Annuler cette réservation ?")).toBeNull());
  });
});

describe("emails non délivrés", () => {
  const alerte = {
    id: "e1",
    email: "L'email de confirmation",
    renvoi: "la confirmation",
    adresse: "nadia@mail.fr",
    raison: "550 5.1.1 user unknown",
    temporaire: false,
    survenuLe: "12 décembre à 14:32",
  };

  it("le compteur ouvre la fiche, qui propose de corriger l'adresse et de renvoyer", async () => {
    render(
      <ReservationsClient
        avenir={[resa("b1", { emailsNonDelivres: [alerte] }), resa("b2", { nom: "Élodie Martin" })]}
        historique={[]}
        periode="3m"
        groupes={[]}
      />,
    );
    expect(screen.getByText("1 email non délivré")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Nadia Ben Salem · Dim 6 déc" }));

    expect(screen.getByText("L'email de confirmation n'est pas arrivé")).toBeTruthy();
    expect(screen.getByText(/550 5.1.1 user unknown/)).toBeTruthy();
    const champ = screen.getByLabelText("Adresse email");
    await userEvent.clear(champ);
    await userEvent.type(champ, "nadia@gmail.com");
    await userEvent.click(screen.getByRole("button", { name: "Renvoyer la confirmation" }));
    expect(renvoyerEmailNonDelivre).toHaveBeenCalledWith("e1", "nadia@gmail.com");
  });

  it("pas de compteur sans email non délivré", () => {
    rendu();
    expect(screen.queryByText(/non délivrés?$/)).toBeNull();
  });
});
