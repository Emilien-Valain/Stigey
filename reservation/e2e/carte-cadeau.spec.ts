import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import Stripe from "stripe";

// Parcours complet d'une Carte cadeau (ADR-0011), contre la vraie base de test
// (`npm run db:test:start`) :
//   achat public -> paiement Stripe -> webhook -> admin -> Réservation.
//
// Le serveur doit tourner avec un secret de webhook connu du test
// (STRIPE_WEBHOOK_SECRET, défaut ci-dessous), une STRIPE_SECRET_KEY (même
// factice : sans les deux, l'achat en ligne est fermé et /carte-cadeau répond
// 404, voir venteEnLigneOuverte) et RESEND_API_KEY vide : aucun email réel.
// playwright.config.ts fournit des clés factices au serveur qu'il lance.
// Sans vraie clé Stripe de test, la session Checkout ne peut pas
// être créée : le test vérifie alors les données envoyées à l'action et le
// message d'erreur affiché. Avec E2E_STRIPE_CHECKOUT=1 (serveur lancé avec une
// clé sk_test_ réelle), il exige la redirection vers checkout.stripe.com.
// Le paiement lui-même est simulé par un évènement signé localement.

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SECRET_WEBHOOK = process.env.STRIPE_WEBHOOK_SECRET ?? "whsec_e2e_local_uniquement";
const CHECKOUT_REEL = process.env.E2E_STRIPE_CHECKOUT === "1";

const suffixe = Date.now().toString(36);
const SOIN = `Head spa offert e2e ${suffixe}`;
const VARIANTE = "Rituel long";
const PRIX_VARIANTE = 9500;
const BENEFICIAIRE = `Léa Testcarte ${suffixe}`;

let db: Client;
let categorieId: string;
let prestationId: string;
let varianteId: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(
    `insert into categories_prestations (nom) values ($1) returning id`,
    [`Cartes e2e ${suffixe}`],
  );
  categorieId = cat.rows[0].id;
  // Soin à Variantes : la Prestation n'a ni durée ni prix propres.
  const p = await db.query(
    `insert into prestations (nom, categorie_id) values ($1, $2) returning id`,
    [SOIN, categorieId],
  );
  prestationId = p.rows[0].id;
  const v = await db.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes, ordre)
     values ($1, 'Rituel court', 45, 6500, 0), ($1, $2, 90, $3, 1)
     returning id, nom`,
    [prestationId, VARIANTE, PRIX_VARIANTE],
  );
  varianteId = v.rows.find((r) => r.nom === VARIANTE).id;
});

test.afterAll(async () => {
  await db.query(
    `delete from reservations where prestation_id = $1
        or carte_cadeau_id in (select id from cartes_cadeaux where prestation_id = $1)`,
    [prestationId],
  );
  await db.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await db.query(`delete from variantes_prestations where prestation_id = $1`, [prestationId]);
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await db.end();
});

async function seConnecter(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Email").fill("praticienne@stigey.fr");
  await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/admin\/aujourdhui/);
}

// "YYYY-MM-DD" dans `jours` jours (heure locale du test).
function dansJours(jours: number): string {
  const d = new Date();
  d.setDate(d.getDate() + jours);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

test("achat d'une carte cadeau, paiement confirmé par webhook, puis Réservation depuis la carte", async ({
  page,
  request,
}) => {
  // 1. Achat public en deux étapes : soin à Variantes, puis informations et paiement.
  await page.goto("/carte-cadeau");
  await page.getByRole("button", { name: SOIN }).click();
  await page.getByRole("button", { name: VARIANTE }).click();
  await expect(page.getByRole("heading", { name: "Vos informations" })).toBeVisible();
  await page.getByPlaceholder("Awa Diallo").fill("Paul Acheteur");
  await page.getByPlaceholder("awa@exemple.fr").fill("paul.acheteur@example.com");
  await page.getByPlaceholder("Nom de la personne qui reçoit le soin").fill(BENEFICIAIRE);
  // « Offert par » suit le nom de l'acheteur.
  await expect(page.getByPlaceholder("Votre nom, ou « Toute la famille »")).toHaveValue("Paul Acheteur");
  await page.getByRole("checkbox").check();

  const appelAction = page.waitForRequest((r) => r.method() === "POST" && !!r.headers()["next-action"]);
  await page.getByRole("button", { name: "Payer 95 €" }).click();

  // L'action reçoit le soin choisi, sans prix (il est lu en base).
  const corps = (await appelAction).postData() ?? "";
  const [achat] = JSON.parse(corps) as [Record<string, unknown>];
  expect(achat).toEqual({
    prestationId,
    varianteId,
    acheteurNom: "Paul Acheteur",
    acheteurEmail: "paul.acheteur@example.com",
    acheteurTelephone: null,
    beneficiaireNom: BENEFICIAIRE,
    offertPar: "Paul Acheteur",
    cgvAcceptees: true,
    code: null, // pas de code promo saisi (ADR-0016)
  });

  if (CHECKOUT_REEL) {
    await page.waitForURL(/^https:\/\/checkout\.stripe\.com\//);
  } else {
    await expect(page.getByText("Le paiement n'a pas pu démarrer")).toBeVisible();
  }

  // 2. Paiement confirmé : évènement Stripe signé localement.
  const sessionId = `cs_test_e2e_${suffixe}`;
  const payload = JSON.stringify({
    id: `evt_e2e_${suffixe}`,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: "paid",
        amount_total: PRIX_VARIANTE,
        metadata: {
          prestation_id: prestationId,
          variante_id: varianteId,
          acheteur_nom: "Paul Acheteur",
          acheteur_email: "paul.acheteur@example.com",
          acheteur_telephone: "",
          beneficiaire_nom: BENEFICIAIRE,
          offert_par: "Paul Acheteur",
        },
      },
    },
  });
  const signature = new Stripe("sk_test_factice").webhooks.generateTestHeaderString({
    payload,
    secret: SECRET_WEBHOOK,
  });
  const webhook = await request.post("/api/stripe/webhook", {
    data: payload,
    headers: { "content-type": "application/json", "stripe-signature": signature },
  });
  expect(webhook.status()).toBe(200);
  // Relivraison : toujours 200, pas de seconde carte.
  expect(
    (
      await request.post("/api/stripe/webhook", {
        data: payload,
        headers: { "content-type": "application/json", "stripe-signature": signature },
      })
    ).status(),
  ).toBe(200);
  const { rows } = await db.query(
    `select numero, soin_nom, duree_minutes, prix_centimes from cartes_cadeaux
     where stripe_checkout_session_id = $1`,
    [sessionId],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ soin_nom: `${SOIN} – ${VARIANTE}`, duree_minutes: 90, prix_centimes: PRIX_VARIANTE });
  const numero: string = rows[0].numero;

  // 3. La carte apparaît dans l'admin.
  await seConnecter(page);
  await page.goto("/admin/cartes-cadeaux");
  await page.getByPlaceholder("Numéro ou nom…").fill(numero);
  await page.getByRole("button", { name: `Détail de la carte ${numero}` }).click();
  await expect(page.getByText(BENEFICIAIRE).filter({ visible: true }).first()).toBeVisible();

  // 4. Réservation depuis la carte : premier jour avec un Créneau libre.
  await page.getByRole("button", { name: "Créer la réservation" }).click();
  const creneau = page.getByRole("group", { name: "Créneaux libres" }).getByRole("button").first();
  let jour = "";
  for (let i = 14; i < 40 && !jour; i++) {
    await page.getByLabel("Jour").fill(dansJours(i));
    await expect(page.getByText("Recherche des créneaux…")).toBeHidden();
    if (await creneau.isVisible().catch(() => false)) jour = dansJours(i);
  }
  expect(jour, "aucun jour libre trouvé").not.toBe("");
  await creneau.click();
  await expect(page.getByLabel("Nom du bénéficiaire")).toHaveValue(BENEFICIAIRE);
  await page.getByLabel("Email", { exact: true }).fill("lea.testcarte@example.com");
  await page.getByRole("button", { name: "Confirmer la réservation" }).click();
  await expect(page.getByText(/Réservation créée/)).toBeVisible();

  // 5. Elle apparaît dans les Réservations avec le numéro de la carte.
  await page.goto("/admin/reservations");
  await expect(page.getByText(`Carte cadeau ${numero}`).filter({ visible: true }).first()).toBeVisible();
  const { rows: resa } = await db.query(
    `select r.heure_debut, r.heure_fin, r.prix_centimes, c.etat
     from reservations r join cartes_cadeaux_etat c on c.id = r.carte_cadeau_id
     where c.numero = $1`,
    [numero],
  );
  expect(resa).toHaveLength(1);
  expect(resa[0]).toMatchObject({ prix_centimes: PRIX_VARIANTE, etat: "utilisee" });
});
