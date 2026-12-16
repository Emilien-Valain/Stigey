import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vendreCarteAuSalon } from "@/lib/actions/cartes-cadeaux-admin";
import { envoyerLienPaiementCarte, renvoyerLienPaiement } from "@/lib/actions/commandes-cartes-admin";
import type { CommandeItem } from "./CommandesEnAttente";
import CartesCadeauxClient, { type CarteItem, type SoinOffrable } from "./CartesCadeauxClient";

// Les actions sont testées contre la base ailleurs : ici, seule la modale.
vi.mock("@/lib/actions/cartes-cadeaux-admin", () => ({
  creerReservationDepuisCarte: vi.fn(),
  listerCreneauxPourCarte: vi.fn(),
  marquerCarteRemboursee: vi.fn(),
  prolongerCarte: vi.fn(),
  renvoyerEmailCarte: vi.fn(),
  vendreCarteAuSalon: vi.fn(),
}));

vi.mock("@/lib/actions/commandes-cartes-admin", () => ({
  envoyerLienPaiementCarte: vi.fn(),
  renvoyerLienPaiement: vi.fn(async () => ({})),
  annulerCommandeCarte: vi.fn(async () => ({})),
}));
vi.mock("@/lib/actions/emails-non-delivres-admin", () => ({
  marquerEmailTraite: vi.fn(async () => ({})),
  renvoyerEmailNonDelivre: vi.fn(async () => ({})),
}));

afterEach(cleanup);

function carte(etat: CarteItem["etat"], envoyeeLe = "6 décembre 2026 à 14:32"): CarteItem {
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
    envoyeeLe,
    questions: [],
    emailsNonDelivres: [],
    parLien: false,
  };
}

async function ouvrirDetail(etat: CarteItem["etat"]) {
  render(<CartesCadeauxClient cartes={[carte(etat)]} soins={[]} commandes={[]} paiementEnLigne />);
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

describe("envoi de la carte par email", () => {
  it("le détail dit quand la carte est partie", async () => {
    await ouvrirDetail("valide");
    expect(screen.getByText("Envoyée le 6 décembre 2026 à 14:32")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Renvoyer l'email" })).toBeTruthy();
  });

  it("une carte jamais partie est signalée dans la liste et le détail", async () => {
    render(<CartesCadeauxClient cartes={[carte("valide", "")]} soins={[]} commandes={[]} paiementEnLigne />);
    expect(screen.getAllByText("Email non envoyé").length).toBeGreaterThan(0);

    await userEvent.click(screen.getAllByRole("button", { name: /STG-7K4P|Détail/i })[0]);
    expect(screen.getByText("Pas encore envoyée")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Envoyer l'email" })).toBeTruthy();
  });

  const soins: SoinOffrable[] = [{ id: "p1", nom: "Head spa", tarif: "1 h · 65 €", variantes: [] }];

  async function vendre(email: string) {
    render(<CartesCadeauxClient cartes={[]} soins={soins} commandes={[]} paiementEnLigne />);
    await userEvent.click(screen.getByRole("button", { name: /Vendre une carte/i }));
    await userEvent.selectOptions(screen.getByRole("combobox"), "p1");
    await userEvent.type(screen.getByLabelText("Nom de l'acheteur"), "Nora Benali");
    if (email) await userEvent.type(screen.getByLabelText(/Email/), email);
    await userEvent.type(screen.getByLabelText("Pour (bénéficiaire)"), "Yasmine");
    await userEvent.click(screen.getByRole("button", { name: "Enregistrer la vente" }));
  }

  it("vente au salon avec email : confirme l'envoi et l'adresse", async () => {
    vi.mocked(vendreCarteAuSalon).mockResolvedValueOnce({ carteId: "c9", numero: "STG-AAAA", email: "envoye" });
    await vendre("nora@exemple.fr");
    expect(screen.getByRole("status").textContent).toContain("Email envoyé à nora@exemple.fr");
  });

  it("vente au salon dont l'email échoue : le dit et propose de réessayer", async () => {
    vi.mocked(vendreCarteAuSalon).mockResolvedValueOnce({ carteId: "c9", numero: "STG-AAAA", email: "echec" });
    await vendre("nora@exemple.fr");
    expect(screen.getByRole("alert").textContent).toContain("n'est pas parti");
    expect(screen.getByRole("button", { name: "Réessayer l'envoi" })).toBeTruthy();
  });

  it("vente au salon sans email : dit qu'aucun email n'est parti", async () => {
    vi.mocked(vendreCarteAuSalon).mockResolvedValueOnce({ carteId: "c9", numero: "STG-AAAA", email: "sans_email" });
    await vendre("");
    expect(screen.getByRole("status").textContent).toContain("Aucun email envoyé");
  });
});

// ADR-0013 : prix figé avec la promotion ; vente au salon au prix du jour.
describe("promotions", () => {
  const PRIX_PROMO = "32 € (au lieu de 40 €, Offre de janvier)";

  it("la liste et le détail affichent le prix payé, le prix initial et la promotion", async () => {
    render(<CartesCadeauxClient cartes={[{ ...carte("valide"), prix: PRIX_PROMO }]} soins={[]} commandes={[]} paiementEnLigne />);
    expect(screen.getAllByText(PRIX_PROMO).length).toBeGreaterThan(0);

    await userEvent.click(screen.getAllByRole("button", { name: /STG-7K4P|Détail/i })[0]);
    expect(screen.getByText(`Head spa · ${PRIX_PROMO}`)).toBeTruthy();
  });

  it("la vente au salon propose le soin au prix du jour", async () => {
    const soins: SoinOffrable[] = [
      { id: "p1", nom: "Head spa", tarif: "1 h · 38 € (au lieu de 45 €, -15 %)", variantes: [] },
    ];
    render(<CartesCadeauxClient cartes={[]} soins={soins} commandes={[]} paiementEnLigne />);
    await userEvent.click(screen.getByRole("button", { name: /Vendre une carte/i }));
    expect(screen.getByRole("option", { name: "Head spa — 1 h · 38 € (au lieu de 45 €, -15 %)" })).toBeTruthy();
  });
});

// ADR-0015 : vente payée en ligne par lien, commandes en attente.
describe("paiement en ligne par lien", () => {
  const soins: SoinOffrable[] = [{ id: "p1", nom: "Head spa", tarif: "1 h · 65 €", variantes: [] }];

  it("« En ligne » rend l'email obligatoire et envoie le lien, à copier ensuite", async () => {
    vi.mocked(vendreCarteAuSalon).mockClear();
    vi.mocked(envoyerLienPaiementCarte).mockResolvedValueOnce({
      commandeId: "k1",
      lien: "https://stigey.com/carte-cadeau/payer/abc",
      email: "envoye",
    });
    render(<CartesCadeauxClient cartes={[]} soins={soins} commandes={[]} paiementEnLigne />);
    await userEvent.click(screen.getByRole("button", { name: /Vendre une carte/i }));
    await userEvent.click(screen.getByRole("radio", { name: /En ligne/ }));
    await userEvent.selectOptions(screen.getByRole("combobox"), "p1");
    await userEvent.type(screen.getByLabelText("Nom de l'acheteur"), "Nora Benali");
    const email = screen.getByLabelText(/le lien de paiement y est envoyé/);
    expect((email as HTMLInputElement).required).toBe(true);
    await userEvent.type(email, "nora@exemple.fr");
    await userEvent.type(screen.getByLabelText("Pour (bénéficiaire)"), "Yasmine");
    await userEvent.click(screen.getByRole("button", { name: "Envoyer le lien de paiement" }));

    expect(envoyerLienPaiementCarte).toHaveBeenCalledWith(
      expect.objectContaining({ prestationId: "p1", acheteurEmail: "nora@exemple.fr", offertPar: "Nora Benali" }),
    );
    expect(vendreCarteAuSalon).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Lien de paiement envoyé à nora@exemple.fr");
    expect(screen.getByRole("button", { name: "Copier le lien" })).toBeTruthy();
  });

  it("« En ligne » est grisé sans paiement en ligne configuré", async () => {
    render(<CartesCadeauxClient cartes={[]} soins={soins} commandes={[]} paiementEnLigne={false} />);
    await userEvent.click(screen.getByRole("button", { name: /Vendre une carte/i }));
    expect((screen.getByRole("radio", { name: /En ligne/ }) as HTMLInputElement).disabled).toBe(true);
  });

  it("une commande en attente s'ouvre et se renvoie à l'adresse corrigée", async () => {
    const commande: CommandeItem = {
      id: "k2",
      soin: "Head spa",
      prix: "65 €",
      beneficiaire: "Yasmine",
      offertPar: "Nora",
      acheteur: "Nora Benali",
      acheteurEmail: "nora@exemple.fr",
      acheteurTelephone: "",
      expiree: true,
      expireLe: "15 janvier 2027",
      lienEnvoyeLe: "16 décembre à 14:32",
      lien: "https://stigey.com/carte-cadeau/payer/abc",
      emailsNonDelivres: [],
    };
    render(<CartesCadeauxClient cartes={[]} soins={[]} commandes={[commande]} paiementEnLigne />);
    expect(screen.getByText("En attente de paiement (1)")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Nora Benali/ }));
    await userEvent.click(screen.getByRole("button", { name: "Renvoyer le lien" }));
    const champ = screen.getByLabelText("Email de l'acheteur");
    await userEvent.clear(champ);
    await userEvent.type(champ, "nora@gmail.com");
    await userEvent.click(screen.getByRole("button", { name: "Renvoyer" }));
    expect(renvoyerLienPaiement).toHaveBeenCalledWith("k2", "nora@gmail.com");
    expect(screen.getByRole("status").textContent).toContain("Lien renvoyé à nora@gmail.com");
  });
});
