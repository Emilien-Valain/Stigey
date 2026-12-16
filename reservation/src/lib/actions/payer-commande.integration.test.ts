// @vitest-environment node
// Paiement d'une commande par son lien (ADR-0015) : base locale réelle
// (`npm run db:test:start`, ADR-0007), API Stripe simulée.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessions = { create: vi.fn(), retrieve: vi.fn() };
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({ checkout: { sessions } }) }));

const { payerCommandeCarte } = await import("./cartes-cadeaux-publiques");

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
let db: Client;
let categorieId: string;
let prestationId: string;

beforeAll(async () => {
  process.loadEnvFile(".env.local");
  process.env.STRIPE_SECRET_KEY = "sk_test_factice";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_factice";
  process.env.SITE_URL = "https://stigey.test";
  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ('Payer commande ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await db.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa payer', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await db.query(`delete from commandes_cartes where prestation_id = $1`, [prestationId]);
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

beforeEach(() => {
  sessions.create.mockReset();
  sessions.retrieve.mockReset();
  sessions.create.mockResolvedValue({ id: "cs_test_nouvelle", url: "https://checkout.stripe.test/nouvelle" });
});

async function creerCommande(sql = ""): Promise<{ id: string; jeton: string }> {
  const jeton = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
  const { rows } = await db.query(
    `insert into commandes_cartes (jeton, prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, acheteur_email, beneficiaire_nom, offert_par)
     values ($1, $2, 'Head spa payer', 60, 5200, 'Nora', 'nora@test.fr', 'Yasmine', 'Nora')
     returning id`,
    [jeton, prestationId],
  );
  if (sql) await db.query(`update commandes_cartes set ${sql} where id = $1`, [rows[0].id]);
  return { id: rows[0].id, jeton };
}

describe("payerCommandeCarte", () => {
  it("ouvre une session Checkout au prix figé, avec la commande en métadonnée, et la note", async () => {
    const { id, jeton } = await creerCommande();
    expect(await payerCommandeCarte(jeton, true)).toEqual({ url: "https://checkout.stripe.test/nouvelle" });

    const args = sessions.create.mock.calls[0][0];
    expect(args.customer_email).toBe("nora@test.fr");
    expect(args.line_items[0].price_data.unit_amount).toBe(5200);
    expect(args.metadata).toEqual({ commande_id: id });
    expect(args.cancel_url).toBe(`https://stigey.test/carte-cadeau/payer/${jeton}`);
    const { rows } = await db.query(`select stripe_checkout_session_id from commandes_cartes where id = $1`, [id]);
    expect(rows[0].stripe_checkout_session_id).toBe("cs_test_nouvelle");
  });

  it("réutilise une session encore ouverte (pas de double paiement)", async () => {
    const { jeton } = await creerCommande("stripe_checkout_session_id = 'cs_test_ouverte'");
    sessions.retrieve.mockResolvedValue({ status: "open", url: "https://checkout.stripe.test/ouverte" });
    expect(await payerCommandeCarte(jeton, true)).toEqual({ url: "https://checkout.stripe.test/ouverte" });
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it("refuse sans CGV, avec un jeton inconnu, une commande expirée, annulée ou payée", async () => {
    const { jeton } = await creerCommande();
    expect(await payerCommandeCarte(jeton, false)).toEqual({ erreur: expect.stringMatching(/conditions/) });
    expect(await payerCommandeCarte("x".repeat(40), true)).toEqual({ erreur: expect.stringMatching(/pas valable/) });
    const expiree = await creerCommande("expire_le = now() - interval '1 minute'");
    expect(await payerCommandeCarte(expiree.jeton, true)).toEqual({ erreur: expect.stringMatching(/plus valable/) });
    const annulee = await creerCommande("annulee = true");
    expect(await payerCommandeCarte(annulee.jeton, true)).toEqual({ erreur: expect.stringMatching(/plus valable/) });
    expect(sessions.create).not.toHaveBeenCalled();
  });
});
