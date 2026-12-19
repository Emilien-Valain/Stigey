import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CarteCadeau } from "@/lib/carte-cadeau/types";

// Client Resend simulé : on capture ce qui serait envoyé.
const send = vi.fn();
let clientConfigure = true;

vi.mock("./resend", () => ({
  getResendClient: () => (clientConfigure ? { emails: { send } } : null),
  adresseExpedition: () => "Stigey <test@stigey.fr>",
  praticienneEmail: () => "praticienne@stigey.fr",
  praticienneNom: () => "Sonia Bah",
}));

import { envoyerCarteCadeau, envoyerNotificationCarteVendue } from "./carte-cadeau-emails";
import { urlSite } from "@/lib/url-site";
import {
  envoyerConfirmation,
  envoyerNotificationPraticienne,
  type ReservationPourEmail,
} from "./reservation-emails";

const carte: CarteCadeau = {
  id: "c1",
  numero: "STG-7K4P",
  prestationId: "p1",
  varianteId: null,
  soinNom: "Coiffage – Tresses",
  dureeMinutes: 75,
  prixCentimes: 6500,
  prixInitialCentimes: null,
  promotionId: null,
  promotionNom: null,
  promotionCode: null,
  acheteurNom: "Awa Diallo",
  acheteurEmail: "awa@exemple.fr",
  acheteurTelephone: "06 00 00 00 00",
  beneficiaireNom: "Fatou <b>Diallo</b>",
  offertPar: "Awa",
  valableJusquAu: "2027-06-06",
  origine: "en_ligne",
  etat: "valide",
  reservationId: null,
  createdAt: "2026-12-06T10:00:00Z",
  envoyeeLe: null,
};

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: "e1" }, error: null });
  clientConfigure = true;
  vi.stubEnv("SITE_URL", "https://stigey.fr/");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("envoyerCarteCadeau", () => {
  it("envoie la carte à l'acheteur avec le PDF joint", async () => {
    await envoyerCarteCadeau(carte, pdf);

    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0][0];
    expect(email.to).toBe("awa@exemple.fr");
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].filename).toBe("carte-cadeau-STG-7K4P.pdf");
    expect(email.attachments[0].contentType).toBe("application/pdf");
    expect(Buffer.from(email.attachments[0].content).equals(Buffer.from(pdf))).toBe(true);
  });

  it("contient le récapitulatif, la validité, le téléphone et la rétractation avec le lien CGV", async () => {
    await envoyerCarteCadeau(carte, pdf);
    const html: string = send.mock.calls[0][0].html;

    expect(html).toContain("STG-7K4P");
    expect(html).toContain("Coiffage – Tresses");
    expect(html).toContain("1 h 15");
    expect(html).toContain("6 juin 2027");
    expect(html).toContain("par téléphone au salon");
    expect(html).toContain("06 65 13 95 69");
    expect(html).toContain("14 jours");
    expect(html).toContain('href="https://stigey.fr/cgv-cartes-cadeaux"');
  });

  it("échappe les noms saisis dans le formulaire public", async () => {
    await envoyerCarteCadeau(carte, pdf);
    const html: string = send.mock.calls[0][0].html;

    expect(html).toContain("Fatou &lt;b&gt;Diallo&lt;/b&gt;");
    expect(html).not.toContain("<b>Diallo</b>");
  });

  it("ne fait rien sans email d'acheteur", async () => {
    await expect(envoyerCarteCadeau({ ...carte, acheteurEmail: null }, pdf)).resolves.toBe("sans_email");
    expect(send).not.toHaveBeenCalled();
  });

  it("ne lève jamais d'erreur d'envoi, mais signale l'échec", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValue(new Error("réseau"));
    await expect(envoyerCarteCadeau(carte, pdf)).resolves.toBe("echec");

    send.mockResolvedValue({ data: null, error: { message: "domaine non vérifié" } });
    await expect(envoyerCarteCadeau(carte, pdf)).resolves.toBe("echec");

    expect(erreur).toHaveBeenCalledTimes(2);
    erreur.mockRestore();
  });

  it("ne fait rien si Resend n'est pas configuré", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    clientConfigure = false;
    await expect(envoyerCarteCadeau(carte, pdf)).resolves.toBe("non_configure");
    expect(send).not.toHaveBeenCalled();
    info.mockRestore();
  });
});

describe("envoyerNotificationCarteVendue", () => {
  it("prévient la praticienne avec numéro, soin, acheteur et bénéficiaire", async () => {
    await envoyerNotificationCarteVendue(carte);

    const email = send.mock.calls[0][0];
    expect(email.to).toBe("praticienne@stigey.fr");
    expect(email.subject).toContain("Nouvelle carte cadeau vendue");
    expect(email.attachments).toBeUndefined();
    expect(email.html).toContain("STG-7K4P");
    expect(email.html).toContain("Coiffage – Tresses");
    expect(email.html).toContain("Awa Diallo");
    expect(email.html).toContain("awa@exemple.fr");
    expect(email.html).toContain("Fatou &lt;b&gt;Diallo&lt;/b&gt;");
    expect(email.html).toContain("65 €");
  });
});

describe("urlSite", () => {
  it("retombe sur le domaine de production Vercel puis sur localhost", () => {
    vi.stubEnv("SITE_URL", undefined);
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "stigey.vercel.app");
    expect(urlSite()).toBe("https://stigey.vercel.app");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", undefined);
    expect(urlSite()).toBe("http://localhost:3000");
  });
});

describe("envoyerConfirmation et envoyerNotificationPraticienne avec carte cadeau", () => {
  const reservation: ReservationPourEmail = {
    id: "r1",
    jour: "2027-01-12",
    heureDebut: "10:00",
    heureFin: "11:15",
    nom: "Fatou Diallo",
    email: "fatou@exemple.fr",
    icsSequence: 0,
    prestationNom: "Coiffage – Tresses",
  };

  it("mentionne le règlement par carte cadeau quand un numéro est fourni", async () => {
    await envoyerConfirmation({ ...reservation, carteCadeauNumero: "STG-7K4P" });
    expect(send.mock.calls[0][0].html).toContain("Réglé par carte cadeau n° <strong>STG-7K4P</strong>");
  });

  it("reste identique sans numéro de carte", async () => {
    await envoyerConfirmation(reservation);
    await envoyerConfirmation({ ...reservation, carteCadeauNumero: null });
    const [sans, avecNull] = send.mock.calls.map((c) => c[0].html as string);
    expect(sans).not.toContain("carte cadeau");
    expect(avecNull).toBe(sans);
  });

  it("la notification à la praticienne mentionne la carte cadeau quand un numéro est fourni", async () => {
    await envoyerNotificationPraticienne({ ...reservation, carteCadeauNumero: "STG-7K4P" });
    expect(send.mock.calls[0][0].to).toBe("praticienne@stigey.fr");
    expect(send.mock.calls[0][0].html).toContain("Réglé par carte cadeau n° <strong>STG-7K4P</strong>");
  });

  it("la notification à la praticienne reste identique sans numéro de carte", async () => {
    await envoyerNotificationPraticienne(reservation);
    await envoyerNotificationPraticienne({ ...reservation, carteCadeauNumero: null });
    const [sans, avecNull] = send.mock.calls.map((c) => c[0].html as string);
    expect(sans).not.toContain("carte cadeau");
    expect(avecNull).toBe(sans);
  });
});
