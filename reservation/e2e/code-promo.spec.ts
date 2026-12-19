import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// Parcours d'un Code promo (ADR-0016), contre la vraie base de test
// (`npm run db:test:start`) : création dans l'admin, invisible sur le site,
// lien ?code= qui l'applique dans le tunnel, Réservation au prix du code,
// compteur dans l'admin, puis plafond atteint et refus dans le tunnel.
// Le soin est créé par le test ; tout est supprimé en base à la fin.

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const suffixe = Date.now().toString(36);
const SOIN = `Soin code e2e ${suffixe}`;
const PROMO = `Code e2e ${suffixe}`;
const CODE = `E2E${suffixe.toUpperCase()}`.slice(0, 30);
const CLIENT = `Cliente code ${suffixe}`;
// 45 € à -20 % = 36 €.
const PRIX = "45 €";
const PRIX_REDUIT = "36 €";

let db: Client;
let prestationId: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  const cat = await db.query(`select id from categories_prestations where actif order by ordre limit 1`);
  const p = await db.query(
    `insert into prestations (nom, categorie_id, duree_minutes, prix_centimes, accroche, description, cible)
     values ($1, $2, 60, 4500, 'Un soin de test', 'Créé par e2e/code-promo.spec.ts.', 'Les tests')
     returning id`,
    [SOIN, cat.rows[0].id],
  );
  prestationId = p.rows[0].id;
});

test.afterAll(async () => {
  await db.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await db.query(
    `delete from promotions where id in
       (select promotion_id from promotions_prestations where prestation_id = $1)`,
    [prestationId],
  );
  await db.query(`delete from prestations where id = $1`, [prestationId]);
  await db.end();
});

async function seConnecter(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Email").fill("praticienne@stigey.fr");
  await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/admin\/aujourdhui/);
}

function jourParis(jours = 0): string {
  const d = new Date(Date.now() + jours * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
}

// Tunnel jusqu'aux coordonnées : soin, puis dernier créneau du premier jour libre.
async function allerAuxCoordonnees(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("button", { name: new RegExp(SOIN) }).click();
  await expect(page.getByRole("heading", { name: "Choisissez votre créneau" })).toBeVisible();
  const jours = page.locator("[data-scroll] button:enabled");
  const creneaux = page.getByRole("button", { name: /^\d{1,2}:\d{2}$/ });
  let trouve = false;
  for (let i = 0; i < (await jours.count()); i++) {
    await jours.nth(i).click();
    await expect(page.getByText("Chargement des créneaux…")).toBeHidden();
    if ((await creneaux.count()) > 0) {
      trouve = true;
      break;
    }
  }
  expect(trouve, "aucun jour affiché n'a de créneau libre").toBe(true);
  await creneaux.last().click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Vos coordonnées" })).toBeVisible();
}

test("code promo : invisible sur le site, lien ?code=, réservation au prix du code, plafond", async ({
  page,
}, testInfo) => {
  // 1. Création dans l'admin : code, plafond 1.
  await seConnecter(page);
  await page.goto("/admin/promotions");
  await page.getByRole("button", { name: "Nouvelle promotion" }).click();
  await page.getByLabel("Nom", { exact: true }).fill(PROMO);
  await page.getByLabel("Code promo (facultatif)").fill(CODE.toLowerCase());
  await expect(page.getByLabel("Code promo (facultatif)")).toHaveValue(CODE);
  await expect(page.getByText("Afficher le nom sur le site")).toHaveCount(0);
  await page.getByLabel("Réduction (%)").fill("20");
  await page.getByLabel("Nombre d'utilisations (vide = illimité)").fill("1");
  await page.getByLabel("Fin (incluse)").fill(jourParis(30));
  await page.getByRole("checkbox", { name: SOIN }).check();
  await page.screenshot({ path: testInfo.outputPath("admin-formulaire.png"), fullPage: true });
  await page.getByRole("button", { name: "Enregistrer" }).click();
  const fiche = page.getByRole("article", { name: PROMO });
  await expect(fiche).toContainText(`Code ${CODE} · 0 / 1 utilisation`);
  await fiche.screenshot({ path: testInfo.outputPath("admin-fiche.png") });

  // 2. Site public : pas de prix barré pour ce soin.
  await page.goto("/reservation");
  await expect(page.getByRole("button", { name: new RegExp(SOIN) }).locator("s")).toHaveCount(0);

  // 3. Lien partagé : le code s'applique en arrivant aux coordonnées.
  await allerAuxCoordonnees(page, `/reservation?code=${CODE}`);
  await expect(page.getByText(`Code ${CODE} : -20 %`)).toBeVisible();
  await expect(page.getByText(`${PRIX_REDUIT} au lieu de ${PRIX}`).first()).toBeAttached();
  await page.screenshot({ path: testInfo.outputPath("tunnel-code-applique.png"), fullPage: true });

  await page.getByPlaceholder("Awa Diallo").fill(CLIENT);
  await page.getByPlaceholder("awa@exemple.fr").fill("cliente.code@example.com");
  await page.locator('button[aria-pressed="false"]').click();
  await page.getByRole("button", { name: "Confirmer ma réservation" }).click();
  await expect(page.getByRole("heading", { name: "C'est réservé." })).toBeVisible();

  // 4. Admin : prix figé avec le code, compteur à 1 / 1.
  await page.goto("/admin/reservations");
  await page.getByPlaceholder("Nom, email, téléphone, carte…").fill(CLIENT);
  await page.getByRole("button", { name: "Détail" }).filter({ visible: true }).first().click();
  await expect(page.getByText(`${PRIX_REDUIT} (au lieu de ${PRIX}, ${PROMO}, code ${CODE})`)).toBeVisible();
  await page.goto("/admin/promotions");
  await expect(page.getByRole("article", { name: PROMO })).toContainText(`Code ${CODE} · 1 / 1 utilisation`);

  // 5. Plafond atteint : refus avec la raison, saisie à la main.
  await allerAuxCoordonnees(page, "/reservation");
  await page.getByRole("button", { name: "J'ai un code promo" }).click();
  await page.getByPlaceholder("NOEL20").fill(CODE);
  await page.getByRole("button", { name: "Appliquer" }).click();
  await expect(page.getByText("Ce code a déjà été utilisé le nombre de fois prévu.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tunnel-code-epuise.png"), fullPage: true });
});
