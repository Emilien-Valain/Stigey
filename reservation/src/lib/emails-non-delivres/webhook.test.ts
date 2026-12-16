// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { domaineDe, lireRebond, signatureResendValide } from "./webhook";
import { rebondCarteActionnable, rebondReservationActionnable, versTagsResend } from "./regles";

const SECRET = `whsec_${Buffer.from("secret-de-test").toString("base64")}`;
const MAINTENANT = 1_800_000_000;

function signer(corps: string, id = "msg_1", ts = MAINTENANT) {
  const cle = Buffer.from(SECRET.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", cle).update(`${id}.${ts}.${corps}`).digest("base64");
  return { id, timestamp: String(ts), signature: `v1,${sig}` };
}

describe("signature du webhook Resend", () => {
  const corps = '{"type":"email.bounced"}';

  it("accepte une signature valide, même parmi plusieurs", () => {
    const e = signer(corps);
    expect(signatureResendValide(SECRET, e, corps, MAINTENANT)).toBe(true);
    expect(
      signatureResendValide(SECRET, { ...e, signature: `v1,AAAA ${e.signature}` }, corps, MAINTENANT),
    ).toBe(true);
  });

  it("refuse un corps modifié, un autre secret, un horodatage trop vieux ou des en-têtes manquants", () => {
    const e = signer(corps);
    expect(signatureResendValide(SECRET, e, corps + " ", MAINTENANT)).toBe(false);
    expect(signatureResendValide("whsec_YXV0cmU=", e, corps, MAINTENANT)).toBe(false);
    expect(signatureResendValide(SECRET, e, corps, MAINTENANT + 301)).toBe(false);
    expect(signatureResendValide(SECRET, { ...e, id: null }, corps, MAINTENANT)).toBe(false);
    expect(signatureResendValide("", e, corps, MAINTENANT)).toBe(false);
  });
});

describe("lecture de l'évènement", () => {
  const rebond = {
    type: "email.bounced",
    data: {
      from: "Stigey <reservations@stigey.com>",
      to: ["Nadia@Mail.fr"],
      subject: "C'est confirmé — Mar 12 mars · 10 h 00",
      bounce: { message: "550 5.1.1 user unknown", type: "Permanent", subType: "General" },
      tags: { type: "confirmation", reservation_id: "abc" },
    },
  };

  it("lit destinataires (en minuscules), sujet, raison, type et tags", () => {
    expect(lireRebond(rebond)).toEqual({
      destinataires: ["nadia@mail.fr"],
      expediteur: "Stigey <reservations@stigey.com>",
      sujet: "C'est confirmé — Mar 12 mars · 10 h 00",
      raison: "550 5.1.1 user unknown",
      temporaire: false,
      tags: { type: "confirmation", reservation_id: "abc" },
    });
  });

  it("repère un refus temporaire", () => {
    const r = lireRebond({ ...rebond, data: { ...rebond.data, bounce: { type: "Transient" } } });
    expect(r?.temporaire).toBe(true);
  });

  it("ignore les autres évènements et les corps malformés", () => {
    expect(lireRebond({ ...rebond, type: "email.delivered" })).toBeNull();
    expect(lireRebond({ type: "email.bounced", data: { to: [] } })).toBeNull();
    expect(lireRebond(null)).toBeNull();
    expect(lireRebond("x")).toBeNull();
  });

  it("domaine d'une adresse, avec ou sans nom", () => {
    expect(domaineDe("Stigey <reservations@Stigey.com>")).toBe("stigey.com");
    expect(domaineDe("a@send.directloc.app")).toBe("send.directloc.app");
    expect(domaineDe("pas une adresse")).toBe("");
  });
});

describe("règles d'alerte", () => {
  const AUJ = "2027-03-10";

  it("Réservation : à venir et confirmée ; l'annulation compte pour une Réservation annulée", () => {
    expect(rebondReservationActionnable("confirmation", { statut: "confirmee", jour: AUJ }, AUJ)).toBe(true);
    expect(rebondReservationActionnable("rappel", { statut: "confirmee", jour: "2027-03-09" }, AUJ)).toBe(false);
    expect(rebondReservationActionnable("confirmation", { statut: "annulee", jour: AUJ }, AUJ)).toBe(false);
    expect(rebondReservationActionnable("annulation", { statut: "annulee", jour: "2027-04-01" }, AUJ)).toBe(true);
    expect(rebondReservationActionnable("annulation", { statut: "confirmee", jour: AUJ }, AUJ)).toBe(false);
  });

  it("Carte : seulement Valide", () => {
    expect(rebondCarteActionnable({ etat: "valide" })).toBe(true);
    expect(rebondCarteActionnable({ etat: "utilisee" })).toBe(false);
    expect(rebondCarteActionnable({ etat: "expiree" })).toBe(false);
  });

  it("tags Resend au format attendu", () => {
    expect(versTagsResend({ type: "carte_cadeau", carte_id: "c1" })).toEqual([
      { name: "type", value: "carte_cadeau" },
      { name: "carte_id", value: "c1" },
    ]);
  });
});
