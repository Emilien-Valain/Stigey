// @vitest-environment node

// Webhook Resend des emails non délivrés (ADR-0015) : évènements signés
// localement avec un secret de test, contre la vraie base locale
// (`npm run db:test:start`, ADR-0007). Seule l'alerte email est simulée.
import { createHmac, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

vi.mock("@/lib/notify/alerte-email-non-delivre", () => ({
  envoyerAlerteEmailNonDelivre: vi.fn(async () => {}),
}));

import { envoyerAlerteEmailNonDelivre } from "@/lib/notify/alerte-email-non-delivre";
import { POST } from "./route";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SECRET = `whsec_${Buffer.from("secret-webhook-resend-test").toString("base64")}`;
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const A_VENIR = jourDeTest(67);
const PASSE = jourDeTest(-3);

let db: Client;
let categorieId: string;
let prestationId: string;

beforeAll(async () => {
  // URL et clé service_role de la base locale.
  process.loadEnvFile(".env.local");
  process.env.RESEND_WEBHOOK_SECRET = SECRET;
  process.env.RESEND_FROM_EMAIL = "Stigey <reservations@stigey.com>";
  process.env.PRATICIENNE_EMAIL = "praticienne@stigey.com";

  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ('Webhook resend ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await db.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa rebonds', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await db.query(`delete from commandes_cartes where prestation_id = $1`, [prestationId]);
  await db.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await db.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

beforeEach(() => vi.mocked(envoyerAlerteEmailNonDelivre).mockClear());

let heure = 8;
async function creerReservation(jour: string, statut = "confirmee"): Promise<string> {
  const debut = `${String(heure).padStart(2, "0")}:00`;
  const fin = `${String(heure).padStart(2, "0")}:45`;
  heure++;
  const { rows } = await db.query(
    `insert into reservations (praticienne_id, prestation_id, nom, email, telephone, jour, heure_debut, heure_fin, statut)
     values ($1, $2, 'Nadia Ben Salem', 'nadia@mail.fr', '07 61 04 83 22', $3, $4, $5, $6) returning id`,
    [PRATICIENNE_ID, prestationId, jour, debut, fin, statut],
  );
  return rows[0].id;
}

async function creerCarte(valableJusquAu = "current_date + 30"): Promise<string> {
  const { rows } = await db.query(
    `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, acheteur_email, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
     values ($1, 'Head spa rebonds', 60, 6500, 'Paul Durand', 'paul@mail.fr', 'Léa', 'Paul',
       ${valableJusquAu}, 'salon')
     returning id`,
    [prestationId],
  );
  return rows[0].id;
}

function requete(corps: string, { secret = SECRET } = {}) {
  const id = `msg_${randomUUID()}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const cle = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const sig = createHmac("sha256", cle).update(`${id}.${ts}.${corps}`).digest("base64");
  return new Request("http://localhost/api/webhooks/resend", {
    method: "POST",
    body: corps,
    headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` },
  });
}

function rebond({
  to = "nadia@mail.fr",
  from = "Stigey <reservations@stigey.com>",
  tags = {} as Record<string, string>,
  type = "Permanent",
}) {
  return JSON.stringify({
    type: "email.bounced",
    created_at: new Date().toISOString(),
    data: {
      email_id: randomUUID(),
      from,
      to: [to],
      subject: "C'est confirmé",
      bounce: { message: "550 5.1.1 user unknown", type, subType: "General" },
      tags,
    },
  });
}

async function poster(corps: string, options?: { secret?: string }) {
  const res = await POST(requete(corps, options));
  return { statut: res.status, message: ((await res.json()) as { message: string }).message };
}

async function lignes(colonne: "reservation_id" | "carte_id" | "commande_id", id: string) {
  const { rows } = await db.query(
    `select type, adresse, temporaire, raison from emails_non_delivres where ${colonne} = $1`,
    [id],
  );
  return rows;
}

describe("webhook Resend : emails non délivrés", () => {
  it("refuse une signature invalide", async () => {
    const { statut } = await poster(rebond({}), { secret: "whsec_YXV0cmU=" });
    expect(statut).toBe(401);
  });

  it("Réservation à venir : enregistre le refus (une ligne par type) et prévient la praticienne", async () => {
    const id = await creerReservation(A_VENIR);
    const corps = rebond({ tags: { type: "confirmation", reservation_id: id } });

    expect(await poster(corps)).toEqual({ statut: 200, message: "alerte" });
    expect(await poster(rebond({ tags: { type: "confirmation", reservation_id: id }, type: "Transient" }))).toEqual({
      statut: 200,
      message: "alerte",
    });

    expect(await lignes("reservation_id", id)).toEqual([
      { type: "confirmation", adresse: "nadia@mail.fr", temporaire: true, raison: "550 5.1.1 user unknown" },
    ]);
    expect(envoyerAlerteEmailNonDelivre).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "confirmation",
        adresse: "nadia@mail.fr",
        client: { nom: "Nadia Ben Salem", telephone: "07 61 04 83 22" },
        contexte: expect.objectContaining({ genre: "reservation", jour: A_VENIR }),
      }),
    );
  });

  it("Réservation passée ou annulée : rien n'est enregistré ni envoyé", async () => {
    const passee = await creerReservation(PASSE);
    const annulee = await creerReservation(A_VENIR, "annulee");
    for (const id of [passee, annulee]) {
      expect((await poster(rebond({ tags: { type: "rappel", reservation_id: id } }))).message).toBe(
        "non_actionnable",
      );
      expect(await lignes("reservation_id", id)).toEqual([]);
    }
    expect(envoyerAlerteEmailNonDelivre).not.toHaveBeenCalled();
  });

  it("Carte valide : enregistré ; carte expirée : ignoré", async () => {
    const valide = await creerCarte();
    const expiree = await creerCarte("current_date - 1");
    expect((await poster(rebond({ to: "paul@mail.fr", tags: { type: "carte_cadeau", carte_id: valide } }))).message).toBe(
      "alerte",
    );
    expect(await lignes("carte_id", valide)).toHaveLength(1);
    expect((await poster(rebond({ to: "paul@mail.fr", tags: { type: "carte_cadeau", carte_id: expiree } }))).message).toBe(
      "non_actionnable",
    );
    expect(await lignes("carte_id", expiree)).toEqual([]);
  });

  it("lien de paiement d'une commande en attente : enregistré ; commande annulée : ignoré", async () => {
    const creer = async (annulee: boolean) =>
      (
        await db.query(
          `insert into commandes_cartes (jeton, prestation_id, soin_nom, duree_minutes, prix_centimes,
             acheteur_nom, acheteur_email, beneficiaire_nom, offert_par, annulee)
           values ($1, $2, 'Head spa rebonds', 60, 6500, 'Nora', 'nora@mail.fr', 'Yasmine', 'Nora', $3)
           returning id`,
          [`${randomUUID()}${randomUUID()}`.replaceAll("-", ""), prestationId, annulee],
        )
      ).rows[0].id as string;
    const enAttente = await creer(false);
    const annulee = await creer(true);
    const tags = (id: string) => ({ type: "lien_paiement", commande_id: id });

    expect((await poster(rebond({ to: "nora@mail.fr", tags: tags(enAttente) }))).message).toBe("alerte");
    expect(await lignes("commande_id", enAttente)).toHaveLength(1);
    expect(envoyerAlerteEmailNonDelivre).toHaveBeenCalledWith(
      expect.objectContaining({ type: "lien_paiement", contexte: { genre: "commande", soin: "Head spa rebonds" } }),
    );
    expect((await poster(rebond({ to: "nora@mail.fr", tags: tags(annulee) }))).message).toBe("non_actionnable");
  });

  it("email d'un autre domaine du compte Resend : ignoré", async () => {
    const id = await creerReservation(A_VENIR);
    const corps = rebond({ from: "DirectLoc <x@send.directloc.app>", tags: { type: "confirmation", reservation_id: id } });
    expect((await poster(corps)).message).toBe("autre_domaine");
    expect(await lignes("reservation_id", id)).toEqual([]);
    expect(envoyerAlerteEmailNonDelivre).not.toHaveBeenCalled();
  });

  it("email sans tags : alerte simple ; adresse de la praticienne : pas d'alerte en boucle", async () => {
    expect((await poster(rebond({ to: "inconnu@mail.fr" }))).message).toBe("alerte_sans_cible");
    expect(envoyerAlerteEmailNonDelivre).toHaveBeenCalledWith(
      expect.objectContaining({ type: null, adresse: "inconnu@mail.fr" }),
    );
    vi.mocked(envoyerAlerteEmailNonDelivre).mockClear();
    expect((await poster(rebond({ to: "Praticienne@stigey.com" }))).message).toBe("praticienne");
    expect(envoyerAlerteEmailNonDelivre).not.toHaveBeenCalled();
  });

  it("autres évènements : ignorés", async () => {
    const corps = JSON.stringify({ type: "email.delivered", data: { to: ["a@b.fr"] } });
    expect(await poster(corps)).toEqual({ statut: 200, message: "ignoré" });
  });
});
