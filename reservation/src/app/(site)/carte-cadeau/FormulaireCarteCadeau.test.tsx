import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Categorie, Prestation } from "@/lib/data/prestations";
import FormulaireCarteCadeau from "./FormulaireCarteCadeau";

// L'action est implémentée ailleurs (Stripe) : ici on ne teste que le formulaire.
vi.mock("@/lib/actions/cartes-cadeaux-publiques", () => ({
  demarrerAchatCarteCadeau: vi.fn(),
}));
import { demarrerAchatCarteCadeau } from "@/lib/actions/cartes-cadeaux-publiques";
const action = vi.mocked(demarrerAchatCarteCadeau);

const categories: Categorie[] = [{ id: "cat-1", nom: "Head spa" }];

function prestation(p: Partial<Prestation> & Pick<Prestation, "id" | "nom">): Prestation {
  return {
    duree: "1 h",
    prix: "60 €",
    dureeMinutes: 60,
    prixCentimes: 6000,
    variantes: [],
    accroche: "",
    description: "",
    cible: "",
    categorieId: "cat-1",
    miseEnAvant: false,
    promotion: null,
    offrable: true,
    image: "",
    ...p,
  };
}

const simple = prestation({ id: "p-simple", nom: "Head spa signature" });
const aVariantes = prestation({
  id: "p-var",
  nom: "Coiffage",
  duree: "45 min – 1 h",
  prix: "à partir de 40 €",
  dureeMinutes: null,
  prixCentimes: null,
  variantes: [
    { id: "v-tresses", nom: "Tresses", duree: "1 h", dureeMinutes: 60, prix: "55 €", prixCentimes: 5500 },
    { id: "v-chignon", nom: "Chignon", duree: "45 min", dureeMinutes: 45, prix: "40 €", prixCentimes: 4000 },
  ],
});

function rendre(props: { prestationInitialeId?: string; rediriger?: (url: string) => void } = {}) {
  const user = userEvent.setup();
  render(
    <FormulaireCarteCadeau
      categories={categories}
      prestations={[simple, aVariantes]}
      {...props}
    />,
  );
  return user;
}

async function remplirCoordonnees(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Prénom et nom"), "Awa Diallo");
  await user.type(screen.getByLabelText("E-mail"), "awa@exemple.fr");
  await user.type(screen.getByLabelText("Pour"), "Mariam");
}

beforeEach(() => {
  action.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("FormulaireCarteCadeau", () => {
  it("préremplit « Offert par » avec le nom de l'acheteur tant qu'il n'est pas modifié", async () => {
    const user = rendre();
    const nom = screen.getByLabelText("Prénom et nom");
    const offertPar = screen.getByLabelText("Offert par");

    await user.type(nom, "Awa");
    expect(offertPar).toHaveValue("Awa");

    await user.clear(offertPar);
    await user.type(offertPar, "Toute la famille");
    await user.type(nom, " Diallo");
    expect(offertPar).toHaveValue("Toute la famille");
  });

  it("présélectionne le soin de ?prestation et affiche son prix sur le bouton", () => {
    rendre({ prestationInitialeId: "p-simple" });
    expect(screen.getByRole("radio", { name: "Head spa signature" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Payer 60 €" })).toBeInTheDocument();
  });

  it("ignore un ?prestation inconnu", () => {
    rendre({ prestationInitialeId: "inconnu" });
    expect(screen.getByRole("radio", { name: "Head spa signature" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Payer" })).toBeInTheDocument();
  });

  it("refuse de payer sans les CGV acceptées", async () => {
    const user = rendre({ prestationInitialeId: "p-simple" });
    await remplirCoordonnees(user);
    await user.click(screen.getByRole("button", { name: "Payer 60 €" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/conditions de vente/);
    expect(action).not.toHaveBeenCalled();
  });

  it("exige une Variante pour un soin à options", async () => {
    const user = rendre();
    await user.click(screen.getByRole("radio", { name: "Coiffage" }));
    await remplirCoordonnees(user);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Payer" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Choisissez l'option de « Coiffage »");
    expect(action).not.toHaveBeenCalled();

    await user.click(screen.getByRole("radio", { name: "Chignon" }));
    expect(screen.getByRole("button", { name: "Payer 40 €" })).toBeInTheDocument();
  });

  it("envoie l'achat complet puis redirige vers le paiement", async () => {
    action.mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/cs_test" });
    const rediriger = vi.fn();
    const user = rendre({ rediriger });

    await user.click(screen.getByRole("radio", { name: "Coiffage" }));
    await user.click(screen.getByRole("radio", { name: "Tresses" }));
    await remplirCoordonnees(user);
    await user.type(screen.getByLabelText(/Téléphone/), "06 12 34 56 78");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Payer 55 €" }));

    expect(action).toHaveBeenCalledWith({
      prestationId: "p-var",
      varianteId: "v-tresses",
      acheteurNom: "Awa Diallo",
      acheteurEmail: "awa@exemple.fr",
      acheteurTelephone: "06 12 34 56 78",
      beneficiaireNom: "Mariam",
      offertPar: "Awa Diallo",
      cgvAcceptees: true,
    });
    expect(rediriger).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test");
  });

  it("affiche le prix réduit, le prix initial barré et la pastille pendant une Promotion", async () => {
    const user = userEvent.setup();
    const promotion = { pourcentage: 15, fin: "2027-01-31", nom: "Offre de janvier" };
    render(
      <FormulaireCarteCadeau
        categories={categories}
        prestations={[
          { ...simple, promotion: { prestationId: simple.id, ...promotion } },
          { ...aVariantes, promotion: { prestationId: aVariantes.id, ...promotion } },
        ]}
        prestationInitialeId="p-simple"
      />,
    );

    // 60 € à -15 % = 51 € ; dès 40 € -> 34 €.
    expect(screen.getAllByText("Offre de janvier · -15 % jusqu'au 31 janvier")).not.toHaveLength(0);
    expect(screen.getAllByText("au lieu de 60 €", { exact: false })).not.toHaveLength(0);
    expect(screen.getByText("au lieu de 40 €", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Payer 51 €" })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Coiffage" }));
    await user.click(screen.getByRole("radio", { name: "Tresses" }));
    // 55 € à -15 % = 46,75 € -> 46 € (euro inférieur).
    expect(screen.getByRole("button", { name: "Payer 46 €" })).toBeInTheDocument();
  });

  it("affiche l'erreur renvoyée par l'action sous le formulaire", async () => {
    action.mockResolvedValue({ erreur: "Ce soin n'est plus proposé en carte cadeau." });
    const rediriger = vi.fn();
    const user = rendre({ prestationInitialeId: "p-simple", rediriger });
    await remplirCoordonnees(user);
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Payer 60 €" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce soin n'est plus proposé en carte cadeau.",
    );
    expect(action.mock.calls[0][0].acheteurTelephone).toBeNull();
    expect(rediriger).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Payer 60 €" })).toBeEnabled();
  });
});
