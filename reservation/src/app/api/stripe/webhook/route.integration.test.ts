// @vitest-environment node

// Webhook Stripe des Cartes cadeaux (ADR-0011) : évènements signés localement
// avec un secret de test (aucun appel à l'API Stripe), contre la vraie base
// locale (`npm run db:test:start`, ADR-0007). Seuls les emails sont simulés.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify/carte-cadeau-emails", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notify/carte-cadeau-emails")>()),
  envoyerCarteCadeau: vi.fn(async () => "envoye" as const),
  envoyerNotificationCarteVendue: vi.fn(async () => "envoye" as const),
}));

import { envoyerCarteCadeau, envoyerNotificationCarteVendue } from "@/lib/notify/carte-cadeau-emails";
import { POST } from "./route";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SECRET = "whsec_test_secret_local_uniquement";
const stripe = new Stripe("sk_test_factice");

let db: Client;
let categorieId: string;
let prestationId: string;

beforeAll(async () => {
  // URL et clé service_role de la base locale (copie de .env.local.example).
  process.loadEnvFile(".env.local");
  process.env.STRIPE_SECRET_KEY = "sk_test_factice";
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;

  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ('Webhook cartes ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await db.query(`select enregistrer_prestation(null, $1::jsonb) as id`, [
    JSON.stringify({
      nom: "Head spa webhook",
      categorie_id: categorieId,
      duree_minutes: 60,
      prix_centimes: 6000,
      accroche: "",
      description: "",
      cible: "",
      mise_en_avant: false,
      image_url: "",
    }),
  ]);
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await db.query(`delete from commandes_cartes where prestation_id = $1`, [prestationId]);
  await db.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await db.query(
    `delete from promotions where id in (select promotion_id from promotions_prestations where prestation_id = $1)`,
    [prestationId],
  );
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

beforeEach(() => {
  vi.mocked(envoyerCarteCadeau).mockClear();
  vi.mocked(envoyerNotificationCarteVendue).mockClear();
});

function evenement(
  sessionId: string,
  {
    type = "checkout.session.completed",
    paymentStatus = "paid",
    metadata = {},
  }: { type?: string; paymentStatus?: string; metadata?: Record<string, string> } = {},
) {
  return JSON.stringify({
    id: `evt_${randomUUID()}`,
    object: "event",
    type,
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: paymentStatus,
        amount_total: 5500, // différent du tarif : c'est le montant payé qui compte
        metadata: {
          prestation_id: prestationId,
          variante_id: "",
          acheteur_nom: "Marie Dupont",
          acheteur_email: "marie@test.fr",
          acheteur_telephone: "",
          beneficiaire_nom: "Julie Martin",
          offert_par: "Marie",
          ...metadata,
        },
      },
    },
  });
}

function requete(corps: string, signature = stripe.webhooks.generateTestHeaderString({ payload: corps, secret: SECRET })) {
  return new Request("http://localhost/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": signature, "content-type": "application/json" },
    body: corps,
  });
}

async function cartesDeLaSession(sessionId: string) {
  const { rows } = await db.query(
    `select numero, prix_centimes, prix_initial_centimes, promotion_id, acheteur_telephone, carte_envoyee_le
     from cartes_cadeaux
     where stripe_checkout_session_id = $1`,
    [sessionId],
  );
  return rows;
}

describe("POST /api/stripe/webhook", () => {
  it("crée la carte au montant payé et envoie les deux emails", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    const res = await POST(requete(evenement(sessionId)));

    expect(res.status).toBe(200);
    const cartes = await cartesDeLaSession(sessionId);
    expect(cartes).toHaveLength(1);
    expect(cartes[0].prix_centimes).toBe(5500);
    expect(cartes[0].acheteur_telephone).toBeNull();
    expect(cartes[0].carte_envoyee_le).not.toBeNull();

    expect(envoyerCarteCadeau).toHaveBeenCalledTimes(1);
    const [carte, pdf] = vi.mocked(envoyerCarteCadeau).mock.calls[0];
    expect(carte.numero).toBe(cartes[0].numero);
    expect(carte.acheteurEmail).toBe("marie@test.fr");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    expect(envoyerNotificationCarteVendue).toHaveBeenCalledTimes(1);
  });

  it("si l'email de la carte ne part pas, la carte reste marquée non envoyée", async () => {
    vi.mocked(envoyerCarteCadeau).mockResolvedValueOnce("echec");
    const sessionId = `cs_test_${randomUUID()}`;

    expect((await POST(requete(evenement(sessionId)))).status).toBe(200);
    const cartes = await cartesDeLaSession(sessionId);
    expect(cartes).toHaveLength(1);
    expect(cartes[0].carte_envoyee_le).toBeNull();
    // La praticienne est prévenue quand même : elle renverra la carte depuis l'admin.
    expect(envoyerNotificationCarteVendue).toHaveBeenCalledTimes(1);
  });

  it("une relivraison ne crée pas de doublon et n'envoie rien", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    expect((await POST(requete(evenement(sessionId)))).status).toBe(200);
    vi.mocked(envoyerCarteCadeau).mockClear();
    vi.mocked(envoyerNotificationCarteVendue).mockClear();

    expect((await POST(requete(evenement(sessionId)))).status).toBe(200);
    expect(
      (await POST(requete(evenement(sessionId, { type: "checkout.session.async_payment_succeeded" })))).status,
    ).toBe(200);

    expect(await cartesDeLaSession(sessionId)).toHaveLength(1);
    expect(envoyerCarteCadeau).not.toHaveBeenCalled();
    expect(envoyerNotificationCarteVendue).not.toHaveBeenCalled();
  });

  it("deux livraisons simultanées n'envoient les emails qu'une fois", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    const reponses = await Promise.all([POST(requete(evenement(sessionId))), POST(requete(evenement(sessionId)))]);

    expect(reponses.map((r) => r.status)).toEqual([200, 200]);
    expect(await cartesDeLaSession(sessionId)).toHaveLength(1);
    expect(envoyerCarteCadeau).toHaveBeenCalledTimes(1);
  });

  it("paiement différé pas encore encaissé : aucune carte", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    const res = await POST(requete(evenement(sessionId, { paymentStatus: "unpaid" })));

    expect(res.status).toBe(200);
    expect(await cartesDeLaSession(sessionId)).toHaveLength(0);
    expect(envoyerCarteCadeau).not.toHaveBeenCalled();
  });

  it("signature invalide : 400 et aucune carte", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    const corps = evenement(sessionId);
    const fausse = stripe.webhooks.generateTestHeaderString({ payload: corps, secret: "whsec_autre_secret" });

    expect((await POST(requete(corps, fausse))).status).toBe(400);
    expect((await POST(requete(corps, ""))).status).toBe(400);
    expect(await cartesDeLaSession(sessionId)).toHaveLength(0);
  });

  it("corps modifié après signature : 400", async () => {
    const sessionId = `cs_test_${randomUUID()}`;
    const corps = evenement(sessionId);
    const signature = stripe.webhooks.generateTestHeaderString({ payload: corps, secret: SECRET });
    const altere = corps.replace("5500", "1");

    expect((await POST(requete(altere, signature))).status).toBe(400);
    expect(await cartesDeLaSession(sessionId)).toHaveLength(0);
  });

  describe("promotion (ADR-0013)", () => {
    // Promotion déjà terminée au moment du webhook : la carte garde quand même
    // le prix payé et la promotion transmise par le Checkout.
    async function promotionTerminee() {
      const { rows } = await db.query(
        `insert into promotions (nom, pourcentage, debut, fin)
         values ('Offre webhook', 20, current_date - 10, current_date - 5) returning id`,
      );
      await db.query(`insert into promotions_prestations (promotion_id, prestation_id) values ($1, $2)`, [
        rows[0].id,
        prestationId,
      ]);
      return rows[0].id as string;
    }

    it("fige la promotion et le prix initial des métadonnées, au montant payé", async () => {
      const promotionId = await promotionTerminee();
      const sessionId = `cs_test_${randomUUID()}`;
      const corps = evenement(sessionId, {
        metadata: { promotion_id: promotionId, prix_initial_centimes: "6000" },
      });

      expect((await POST(requete(corps))).status).toBe(200);
      const [carte] = await cartesDeLaSession(sessionId);
      expect(carte.prix_centimes).toBe(5500);
      expect(carte.prix_initial_centimes).toBe(6000);
      expect(carte.promotion_id).toBe(promotionId);
    });

    it("sans promotion dans les métadonnées : ni prix initial ni promotion", async () => {
      const sessionId = `cs_test_${randomUUID()}`;
      expect((await POST(requete(evenement(sessionId)))).status).toBe(200);
      const [carte] = await cartesDeLaSession(sessionId);
      expect(carte.prix_initial_centimes).toBeNull();
      expect(carte.promotion_id).toBeNull();
    });

    it.each([
      ["identifiant malformé", { promotion_id: "pas-un-uuid", prix_initial_centimes: "6000" }],
      ["prix initial absent", { promotion_id: randomUUID(), prix_initial_centimes: "" }],
      ["prix initial invalide", { promotion_id: randomUUID(), prix_initial_centimes: "abc" }],
    ])("métadonnées de promotion invalides (%s) : ignorées", async (_cas, metadata) => {
      const sessionId = `cs_test_${randomUUID()}`;
      expect((await POST(requete(evenement(sessionId, { metadata })))).status).toBe(200);
      const [carte] = await cartesDeLaSession(sessionId);
      expect(carte.prix_centimes).toBe(5500);
      expect(carte.prix_initial_centimes).toBeNull();
      expect(carte.promotion_id).toBeNull();
    });
  });
});

// ADR-0015 : carte commandée au salon, payée par le lien de paiement.
describe("POST /api/stripe/webhook : commande payée par lien", () => {
  async function creerCommande(): Promise<string> {
    const { rows } = await db.query(
      `insert into commandes_cartes (jeton, prestation_id, soin_nom, duree_minutes, prix_centimes,
         acheteur_nom, acheteur_email, acheteur_telephone, beneficiaire_nom, offert_par)
       values ($1, $2, 'Soin figé à la commande', 45, 4800, 'Nora Benali', 'nora@test.fr', '0612345678', 'Yasmine', 'Nora')
       returning id`,
      [randomUUID().replaceAll("-", ""), prestationId],
    );
    return rows[0].id;
  }

  function evenementCommande(sessionId: string, commandeId: string) {
    return JSON.stringify({
      id: `evt_${randomUUID()}`,
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: {
          id: sessionId,
          object: "checkout.session",
          payment_status: "paid",
          amount_total: 4800,
          metadata: { commande_id: commandeId },
        },
      },
    });
  }

  it("crée la carte avec le soin figé sur la commande, la lie à la commande et l'envoie une fois", async () => {
    const commandeId = await creerCommande();
    const sessionId = `cs_test_${randomUUID()}`;
    expect((await POST(requete(evenementCommande(sessionId, commandeId)))).status).toBe(200);
    // Relivraison : rien de plus.
    expect((await POST(requete(evenementCommande(sessionId, commandeId)))).status).toBe(200);

    const { rows } = await db.query(
      `select c.soin_nom, c.duree_minutes, c.prix_centimes, c.origine, c.acheteur_email, c.beneficiaire_nom,
              c.valable_jusqu_au = ((now() at time zone 'Europe/Paris')::date + interval '6 months')::date as six_mois,
              k.etat
       from cartes_cadeaux c join commandes_cartes_etat k on k.carte_id = c.id
       where k.id = $1`,
      [commandeId],
    );
    expect(rows).toEqual([
      {
        soin_nom: "Soin figé à la commande",
        duree_minutes: 45,
        prix_centimes: 4800,
        origine: "en_ligne",
        acheteur_email: "nora@test.fr",
        beneficiaire_nom: "Yasmine",
        six_mois: true,
        etat: "payee",
      },
    ]);
    expect(envoyerCarteCadeau).toHaveBeenCalledTimes(1);
    expect(envoyerNotificationCarteVendue).toHaveBeenCalledTimes(1);
  });

  it("second paiement de la même commande : pas de seconde carte, pas de second envoi", async () => {
    const commandeId = await creerCommande();
    await POST(requete(evenementCommande(`cs_test_${randomUUID()}`, commandeId)));
    vi.mocked(envoyerCarteCadeau).mockClear();
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await POST(requete(evenementCommande(`cs_test_${randomUUID()}`, commandeId)))).status).toBe(200);
    const { rowCount } = await db.query(
      `select 1 from cartes_cadeaux c join commandes_cartes k on k.carte_id = c.id where k.id = $1`,
      [commandeId],
    );
    expect(rowCount).toBe(1);
    expect(envoyerCarteCadeau).not.toHaveBeenCalled();
    expect(erreurs).toHaveBeenCalledWith(expect.stringContaining("payée deux fois"));
    erreurs.mockRestore();
  });

  it("commande annulée entre-temps : le paiement est honoré quand même", async () => {
    const commandeId = await creerCommande();
    await db.query(`update commandes_cartes set annulee = true where id = $1`, [commandeId]);
    expect((await POST(requete(evenementCommande(`cs_test_${randomUUID()}`, commandeId)))).status).toBe(200);
    const { rows } = await db.query(`select etat from commandes_cartes_etat where id = $1`, [commandeId]);
    expect(rows[0].etat).toBe("payee");
  });
});
