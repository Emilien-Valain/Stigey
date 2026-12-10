// @vitest-environment node

// Téléchargement de la Carte cadeau depuis la page merci : carteDeLaSession
// (fonction SQL carte_de_la_session, migration 0012) et la route PDF, contre
// la vraie base locale (`npm run db:test:start`, ADR-0007). Seul Stripe est
// simulé : la session n'est demandée à Stripe que si la carte manque.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const retrieve = vi.fn();
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ checkout: { sessions: { retrieve } } }),
}));

import { carteDeLaSession } from "@/lib/carte-cadeau/carte-de-la-session";
import { GET } from "./route";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const JOUR_MS = 24 * 60 * 60 * 1000;

let db: Client;
let categorieId: string;
let prestationId: string;

function idSession(): string {
  return `cs_test_${randomUUID().replaceAll("-", "")}`;
}

async function creerCarte(sessionId: string, creeeIlYA = "0 days") {
  const { rows } = await db.query(
    `insert into cartes_cadeaux (numero, prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, acheteur_email, beneficiaire_nom, offert_par, valable_jusqu_au, origine,
       stripe_checkout_session_id, created_at)
     values (generer_numero_carte(), $1, 'Head spa merci', 60, 6000, 'Paul', 'paul@example.com',
       'Léa', 'Paul', current_date + 180, 'en_ligne', $2, now() - $3::interval)
     returning numero`,
    [prestationId, sessionId, creeeIlYA],
  );
  return rows[0].numero as string;
}

// Session Stripe telle que retrieve la renvoie (champs lus seulement).
function sessionStripe(p: { paye?: boolean; creeeIlYaJours?: number; carte?: boolean } = {}) {
  return {
    payment_status: (p.paye ?? true) ? "paid" : "unpaid",
    created: Math.floor((Date.now() - (p.creeeIlYaJours ?? 0) * JOUR_MS) / 1000),
    metadata: (p.carte ?? true) ? { prestation_id: prestationId } : {},
  };
}

function telecharger(sessionId: string | null) {
  const url = new URL("http://localhost/carte-cadeau/merci/pdf");
  if (sessionId) url.searchParams.set("session_id", sessionId);
  return GET(new NextRequest(url));
}

beforeAll(async () => {
  // URL et clé anon de la base locale (copie de .env.local.example).
  process.loadEnvFile(".env.local");
  process.env.STRIPE_SECRET_KEY = "sk_test_factice";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_factice";

  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ('Merci cartes ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await db.query(
    `insert into prestations (nom, categorie_id, duree_minutes, prix_centimes)
     values ('Head spa merci', $1, 60, 6000) returning id`,
    [categorieId],
  );
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await db.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

beforeEach(() => {
  retrieve.mockReset();
});

describe("carteDeLaSession", () => {
  it("prête : la carte existe, sans demander à Stripe", async () => {
    const sessionId = idSession();
    const numero = await creerCarte(sessionId);

    const etat = await carteDeLaSession(sessionId);
    expect(etat).toEqual({
      statut: "prete",
      carte: expect.objectContaining({ numero, soinNom: "Head spa merci", beneficiaireNom: "Léa" }),
    });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("en préparation : Stripe confirme le paiement, le webhook n'est pas encore passé", async () => {
    retrieve.mockResolvedValue(sessionStripe());
    expect(await carteDeLaSession(idSession())).toEqual({ statut: "en_preparation" });
  });

  it("indisponible : session non payée", async () => {
    retrieve.mockResolvedValue(sessionStripe({ paye: false }));
    expect((await carteDeLaSession(idSession())).statut).toBe("indisponible");
  });

  it("indisponible : session payée qui n'est pas un achat de carte", async () => {
    retrieve.mockResolvedValue(sessionStripe({ carte: false }));
    expect((await carteDeLaSession(idSession())).statut).toBe("indisponible");
  });

  it("indisponible : session inconnue de Stripe", async () => {
    retrieve.mockRejectedValue(new Error("No such checkout.session"));
    expect((await carteDeLaSession(idSession())).statut).toBe("indisponible");
  });

  it("indisponible : achat de plus de 7 jours, même si la carte existe", async () => {
    const sessionId = idSession();
    await creerCarte(sessionId, "8 days");
    retrieve.mockResolvedValue(sessionStripe({ creeeIlYaJours: 8 }));
    expect((await carteDeLaSession(sessionId)).statut).toBe("indisponible");
  });

  it("indisponible : identifiant malformé, sans appel à Stripe ni à la base", async () => {
    for (const valeur of [null, "", "cs_test_", "pi_123456789012", "cs_test_abc'--1234567"]) {
      expect((await carteDeLaSession(valeur)).statut).toBe("indisponible");
    }
    expect(retrieve).not.toHaveBeenCalled();
  });
});

describe("GET /carte-cadeau/merci/pdf", () => {
  it("sert le PDF de la carte prête", async () => {
    const sessionId = idSession();
    const numero = await creerCarte(sessionId);

    const reponse = await telecharger(sessionId);
    expect(reponse.status).toBe(200);
    expect(reponse.headers.get("content-type")).toBe("application/pdf");
    expect(reponse.headers.get("content-disposition")).toContain(`carte-cadeau-${numero}.pdf`);
    expect(reponse.headers.get("cache-control")).toBe("private, no-store");
    const octets = new Uint8Array(await reponse.arrayBuffer());
    expect(new TextDecoder().decode(octets.slice(0, 5))).toBe("%PDF-");
  });

  it("répond 404 tant que la carte n'est pas prête, ou sans session", async () => {
    retrieve.mockResolvedValue(sessionStripe());
    expect((await telecharger(idSession())).status).toBe(404);
    expect((await telecharger(null)).status).toBe(404);
  });
});
