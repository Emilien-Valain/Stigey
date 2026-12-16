import { beforeEach, describe, expect, it, vi } from "vitest";

// Client Resend simulé : on capture ce qui serait envoyé.
const send = vi.fn();

vi.mock("./resend", () => ({
  getResendClient: () => ({ emails: { send } }),
  adresseExpedition: () => "Stigey <test@stigey.fr>",
  praticienneEmail: () => "praticienne@stigey.fr",
  praticienneNom: () => "Sonia Bah",
}));

import {
  envoyerAnnulation,
  envoyerConfirmation,
  envoyerNotificationPraticienne,
  envoyerRappel,
  envoyerReport,
  type ReservationPourEmail,
} from "./reservation-emails";

const sansEmail: ReservationPourEmail = {
  id: "r1",
  jour: "2027-03-10",
  heureDebut: "10:00",
  heureFin: "11:00",
  nom: "Mariam Coulibaly",
  email: null,
  telephone: "06 33 81 29 54",
  icsSequence: 0,
  prestationNom: "Diagnostic",
};

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ data: { id: "e1" }, error: null });
});

// ADR-0012 : une Réservation saisie sans email ne déclenche aucun email client.
describe("client sans email", () => {
  it.each([
    ["confirmation", () => envoyerConfirmation(sansEmail)],
    ["report", () => envoyerReport(sansEmail, "2027-03-09", "09:00")],
    ["annulation", () => envoyerAnnulation(sansEmail)],
    ["rappel", () => envoyerRappel(sansEmail)],
  ])("n'envoie pas la %s", async (_, envoi) => {
    await envoi();
    expect(send).not.toHaveBeenCalled();
  });

  it("la notification praticienne affiche « Sans email » et l'invitation n'a pas d'invité", async () => {
    await envoyerNotificationPraticienne(sansEmail);
    const email = send.mock.calls[0][0];
    expect(email.to).toBe("praticienne@stigey.fr");
    expect(email.html).toContain("Sans email");
    expect(email.html).toContain("06 33 81 29 54");
    const ics = email.attachments[0].content.toString("utf-8");
    expect(ics).not.toContain("ATTENDEE");
  });
});

describe("client avec email", () => {
  it("envoie la confirmation avec un invité dans l'invitation", async () => {
    await envoyerConfirmation({ ...sansEmail, email: "mariam@test.fr" });
    const email = send.mock.calls[0][0];
    expect(email.to).toBe("mariam@test.fr");
    expect(email.attachments[0].content.toString("utf-8")).toContain(
      "mailto:mariam@test.fr",
    );
  });
});

// ADR-0015 : chaque email client porte ses tags Resend, pour retrouver un refus.
describe("tags des emails clients", () => {
  const avecEmail = { ...sansEmail, email: "mariam@mail.fr" };

  it.each([
    ["confirmation", () => envoyerConfirmation(avecEmail)],
    ["report", () => envoyerReport(avecEmail, "2027-03-09", "09:00")],
    ["annulation", () => envoyerAnnulation(avecEmail)],
    ["rappel", () => envoyerRappel(avecEmail)],
  ])("%s : type et réservation", async (type, envoi) => {
    expect(await envoi()).toBe("envoye");
    expect(send.mock.calls[0][0].tags).toEqual([
      { name: "type", value: type },
      { name: "reservation_id", value: "r1" },
    ]);
  });

  it("un refus de Resend est signalé, pas avalé", async () => {
    send.mockResolvedValueOnce({ data: null, error: { message: "domaine non vérifié" } });
    expect(await envoyerConfirmation(avecEmail)).toBe("echec");
  });

  it("la notification à la praticienne n'a pas de tags", async () => {
    await envoyerNotificationPraticienne(avecEmail);
    expect(send.mock.calls[0][0].tags).toBeUndefined();
  });
});
