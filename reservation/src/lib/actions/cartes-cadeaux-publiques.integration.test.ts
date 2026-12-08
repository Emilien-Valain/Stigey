// @vitest-environment node

// demarrerAchatCarteCadeau (ADR-0011) : validation de l'entrée et prix lu en
// base locale (`npm run db:test:start`, jamais de mock de la base, ADR-0007).
// Seul Stripe est simulé : aucun appel réseau à l'API Stripe.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AchatCarteInput } from "@/lib/carte-cadeau/types";

const { creerSession } = vi.hoisted(() => ({ creerSession: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ checkout: { sessions: { create: creerSession } } }),
}));

import { demarrerAchatCarteCadeau } from "./cartes-cadeaux-publiques";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let db: Client;
let categorieId: string;
let simple: string; // 45 €, offrable
let nonOffrable: string;
let aVariantes: string;
let varianteCourte: string;
let varianteInactive: string;

async function prestation(nom: string, extra: Record<string, unknown>, variantes: unknown[] = []) {
  const { rows } = await db.query(`select enregistrer_prestation(null, $1::jsonb, $2::jsonb) as id`, [
    JSON.stringify({
      nom,
      categorie_id: categorieId,
      duree_minutes: 60,
      prix_centimes: 4500,
      accroche: "",
      description: "",
      cible: "",
      mise_en_avant: false,
      image_url: "",
      ...extra,
    }),
    JSON.stringify(variantes),
  ]);
  return rows[0].id as string;
}

beforeAll(async () => {
  process.loadEnvFile(".env.local");
  process.env.SITE_URL = "https://stigey.test";

  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ('Achat cartes ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;

  simple = await prestation("Head spa achat", {});
  nonOffrable = await prestation("Soin non offrable", { offrable: false });
  aVariantes = await prestation("Tresses achat", {}, [
    { nom: "Courtes", duree_minutes: 90, prix_centimes: 8000 },
    { nom: "Longues", duree_minutes: 180, prix_centimes: 15000 },
    { nom: "Retirée", duree_minutes: 30, prix_centimes: 2000 },
  ]);
  const { rows } = await db.query(
    `select id, nom from variantes_prestations where prestation_id = $1 order by ordre`,
    [aVariantes],
  );
  varianteCourte = rows[0].id;
  varianteInactive = rows[2].id;
  await db.query(`update variantes_prestations set actif = false where id = $1`, [varianteInactive]);
});

afterAll(async () => {
  const ids = [simple, nonOffrable, aVariantes];
  await db.query(`delete from variantes_prestations where prestation_id = any($1)`, [ids]);
  await db.query(`delete from prestations where id = any($1)`, [ids]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

beforeEach(() => {
  creerSession.mockReset();
  creerSession.mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/cs_test_x" });
  // Achat en ligne ouvert (venteEnLigneOuverte) : Stripe lui-même est simulé.
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_factice");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_factice");
});

afterEach(() => vi.unstubAllEnvs());

function achat(changements: Partial<AchatCarteInput> = {}): AchatCarteInput {
  return {
    prestationId: simple,
    varianteId: null,
    acheteurNom: "  Marie Dupont ",
    acheteurEmail: "marie@test.fr",
    acheteurTelephone: "",
    beneficiaireNom: "Julie Martin",
    offertPar: "Marie",
    cgvAcceptees: true,
    ...changements,
  };
}

describe("demarrerAchatCarteCadeau", () => {
  it("refuse tant que Stripe n'est pas configuré, sans appeler Stripe", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const resultat = await demarrerAchatCarteCadeau(achat());
    expect(resultat).toEqual({
      erreur: "L'achat en ligne n'est pas encore ouvert. Appelez le salon pour offrir un soin.",
    });
    expect(creerSession).not.toHaveBeenCalled();
  });

  it("crée une session Checkout au prix lu en base et renvoie son URL", async () => {
    const resultat = await demarrerAchatCarteCadeau(achat());

    expect(resultat).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_x" });
    expect(creerSession).toHaveBeenCalledTimes(1);
    const params = creerSession.mock.calls[0][0];
    expect(params).toMatchObject({
      mode: "payment",
      locale: "fr",
      customer_email: "marie@test.fr",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: 4500,
            product_data: { name: "Carte cadeau – Head spa achat" },
          },
        },
      ],
      invoice_creation: {
        enabled: true,
        invoice_data: { footer: "TVA non applicable, art. 293 B du CGI" },
      },
      metadata: {
        prestation_id: simple,
        variante_id: "",
        acheteur_nom: "Marie Dupont",
        acheteur_email: "marie@test.fr",
        acheteur_telephone: "",
        beneficiaire_nom: "Julie Martin",
        offert_par: "Marie",
      },
      success_url: "https://stigey.test/carte-cadeau/merci?session_id={CHECKOUT_SESSION_ID}",
    });
    expect(params.cancel_url).toMatch(/^https:\/\/stigey\.test\/carte-cadeau/);
    expect(params).not.toHaveProperty("payment_method_types");
    expect(params.metadata).not.toHaveProperty("cgv_acceptees");
  });

  it("prend le prix de la Variante choisie, jamais celui du client", async () => {
    const entree = { ...achat({ prestationId: aVariantes, varianteId: varianteCourte }), prixCentimes: 1 };
    await demarrerAchatCarteCadeau(entree);

    const params = creerSession.mock.calls[0][0];
    expect(params.line_items[0].price_data.unit_amount).toBe(8000);
    expect(params.line_items[0].price_data.product_data.name).toBe("Carte cadeau – Tresses achat – Courtes");
    expect(params.metadata.variante_id).toBe(varianteCourte);
  });

  it.each([
    ["soin non offrable", () => achat({ prestationId: nonOffrable })],
    ["soin inconnu", () => achat({ prestationId: randomUUID() })],
    ["identifiant malformé", () => achat({ prestationId: "pas-un-uuid" })],
    ["Variante manquante", () => achat({ prestationId: aVariantes })],
    ["Variante désactivée", () => achat({ prestationId: aVariantes, varianteId: varianteInactive })],
    ["Variante d'une autre Prestation", () => achat({ varianteId: varianteCourte })],
    ["CGV non acceptées", () => achat({ cgvAcceptees: false })],
    ["email invalide", () => achat({ acheteurEmail: "marie@" })],
    ["bénéficiaire vide", () => achat({ beneficiaireNom: "   " })],
    ["« Offert par » vide", () => achat({ offertPar: "" })],
    ["nom trop long", () => achat({ acheteurNom: "x".repeat(101) })],
    ["téléphone trop long", () => achat({ acheteurTelephone: "0".repeat(31) })],
  ])("refuse : %s", async (_cas, entree) => {
    const resultat = await demarrerAchatCarteCadeau(entree());

    expect(resultat).toHaveProperty("erreur");
    expect(creerSession).not.toHaveBeenCalled();
  });

  it("une panne Stripe devient un message, pas une exception", async () => {
    creerSession.mockRejectedValue(new Error("réseau"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await demarrerAchatCarteCadeau(achat())).toHaveProperty("erreur");
  });
});
