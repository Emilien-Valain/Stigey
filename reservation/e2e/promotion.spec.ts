import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

// Parcours d'une Promotion (ADR-0013), contre la vraie base de test
// (`npm run db:test:start`) : création dans l'admin, prix barré sur le site
// et dans le tunnel, Réservation au prix réduit retrouvée dans l'admin,
// chevauchement refusé, « Terminer maintenant ».
//
// Le soin est créé par le test, dans sa propre catégorie : la promotion ne
// change pas le prix des soins du seed qu'utilisent les autres specs en
// parallèle. Tout est supprimé en base à la fin (la promotion, utilisée par
// une Réservation, ne peut plus l'être depuis l'admin).

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const suffixe = Date.now().toString(36);
const SOIN = `Soin promo e2e ${suffixe}`;
const PROMO = `Offre e2e ${suffixe}`;
const CLIENT = `Cliente promo ${suffixe}`;
// 45 € à -20 % = 36 €.
const PRIX = "45 €";
const PRIX_REDUIT = "36 €";

const MOIS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

let db: Client;
let prestationId: string;

test.beforeAll(async () => {
  db = new Client({ connectionString: CONNECTION_STRING });
  await db.connect();
  // Une catégorie existante du seed : en créer une ici ferait échouer, en
  // parallèle, le test d'admin qui réordonne la liste complète des catégories.
  const cat = await db.query(
    `select id from categories_prestations where actif order by ordre limit 1`,
  );
  const categorieId: string = cat.rows[0].id;
  // En valeur : la pastille de la promotion coexiste avec « Coup de cœur ».
  const p = await db.query(
    `insert into prestations (nom, categorie_id, duree_minutes, prix_centimes, mise_en_avant,
                              accroche, description, cible)
     values ($1, $2, 60, 4500, true, 'Un soin de test', 'Créé par e2e/promotion.spec.ts.', 'Les tests')
     returning id`,
    [SOIN, categorieId],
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

// "YYYY-MM-DD" du jour de Paris, décalé de `jours` jours.
function jourParis(jours = 0): string {
  const d = new Date(Date.now() + jours * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
}

// Même libellé que jourMoisLabel (lib/catalogue) : « 1er janvier », « 9 décembre ».
function jourMois(iso: string): string {
  const [, mois, jour] = iso.split("-").map(Number);
  return `${jour === 1 ? "1er" : jour} ${MOIS[mois - 1]}`;
}

// Formulaire « Nouvelle promotion » rempli pour le soin du test.
async function remplirPromotion(page: Page, nom: string, fin: string) {
  await page.getByRole("button", { name: "Nouvelle promotion" }).click();
  await page.getByLabel("Nom", { exact: true }).fill(nom);
  await page.getByLabel("Afficher le nom sur le site").check();
  await page.getByLabel("Réduction (%)").fill("20");
  await expect(page.getByLabel("Début")).toHaveValue(jourParis());
  await page.getByLabel("Fin (incluse)").fill(fin);
  await page.getByRole("checkbox", { name: SOIN }).check();
  await page.getByRole("button", { name: "Enregistrer" }).click();
}

// Carte du soin sur /prestations.
const carteSoin = (page: Page) =>
  page.locator("main div.relative").filter({ has: page.getByRole("heading", { name: SOIN }) });

test("promotion : prix barré sur le site, réservation au prix réduit, chevauchement refusé, fin anticipée", async ({
  page,
}, testInfo) => {
  const fin = jourParis(30);
  const pastille = `${PROMO} · -20 % jusqu'au ${jourMois(fin)}`;

  // 1. Création dans l'admin.
  await seConnecter(page);
  await page.goto("/admin/promotions");
  await remplirPromotion(page, PROMO, fin);
  const fiche = page.getByRole("article", { name: PROMO });
  await expect(fiche).toBeVisible();
  await expect(fiche.getByText("En cours")).toBeVisible();
  await expect(fiche.getByText("Nom affiché sur le site")).toBeVisible();
  await expect(fiche.getByText(SOIN)).toBeVisible();

  // 2. Site public : la page prérendue (revalidate = 60) est régénérée par
  //    revalidatePath, sans attendre.
  await page.goto("/prestations");
  const carte = carteSoin(page);
  await expect(carte.locator("s")).toHaveText(PRIX);
  await expect(carte.getByText(`${PRIX_REDUIT} au lieu de ${PRIX}`)).toBeAttached();
  await expect(carte.getByText(pastille)).toBeVisible();
  await expect(carte.getByText("Coup de cœur")).toBeVisible();
  await carte.scrollIntoViewIfNeeded();
  await carte.screenshot({ path: testInfo.outputPath("prestations-carte-desktop.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await carte.scrollIntoViewIfNeeded();
  await expect(carte.getByText(pastille)).toBeVisible();
  await carte.screenshot({ path: testInfo.outputPath("prestations-carte-mobile.png") });
  await page.screenshot({ path: testInfo.outputPath("prestations-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  // 3. Tunnel : liste des soins, puis soin choisi et récapitulatif.
  await page.goto("/reservation");
  const choix = page.getByRole("button", { name: new RegExp(SOIN) });
  await expect(choix.locator("s")).toHaveText(PRIX);
  await expect(choix.getByText(pastille)).toBeVisible();
  await choix.screenshot({ path: testInfo.outputPath("tunnel-choix.png") });
  await choix.click();
  await expect(page.getByRole("heading", { name: "Choisissez votre créneau" })).toBeVisible();
  // Récapitulatif : prix du jour, prix initial barré.
  await expect(page.getByText(`${PRIX_REDUIT} au lieu de ${PRIX}`).first()).toBeAttached();

  // Dernier créneau libre du premier jour qui en a : les autres specs prennent
  // le premier, on évite de se le disputer.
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
  // Récapitulatif : prix du jour, prix initial barré.
  await expect(page.locator("s").filter({ hasText: PRIX }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tunnel-recapitulatif.png"), fullPage: true });

  await page.getByPlaceholder("Awa Diallo").fill(CLIENT);
  await page.getByPlaceholder("awa@exemple.fr").fill("cliente.promo@example.com");
  await page.locator('button[aria-pressed="false"]').click();
  await page.getByRole("button", { name: "Confirmer ma réservation" }).click();
  await expect(page.getByRole("heading", { name: "C'est réservé." })).toBeVisible();

  // 4. Admin réservations : prix figé et filtre « Promotion ».
  await page.goto("/admin/reservations");
  await page.getByPlaceholder("Nom, email, téléphone, carte…").fill(CLIENT);
  await expect(page.getByText("1 réservation")).toBeVisible();
  await page.getByRole("button", { name: "Détail" }).filter({ visible: true }).first().click();
  await expect(page.getByText(`${PRIX_REDUIT} (au lieu de ${PRIX}, ${PROMO})`)).toBeVisible();
  await page.getByRole("button", { name: "Fermer" }).click();
  await page.getByPlaceholder("Nom, email, téléphone, carte…").fill("");
  await page.getByLabel("Promotion").selectOption({ label: PROMO });
  await expect(page.getByText("1 réservation")).toBeVisible();
  await expect(page.getByText(CLIENT).filter({ visible: true }).first()).toBeVisible();

  // 5. Chevauchement : même soin, période qui croise la première.
  await page.goto("/admin/promotions");
  await remplirPromotion(page, `${PROMO} bis`, jourParis(5));
  await expect(page.getByRole("alert").filter({ hasText: "Le soin" })).toHaveText(
    `Le soin « ${SOIN} » est déjà dans la promotion « ${PROMO} » à ces dates.`,
  );
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByRole("article", { name: `${PROMO} bis` })).toHaveCount(0);

  // 6. Terminer maintenant : la fin passe à aujourd'hui, jour inclus. La
  //    promotion reste donc « En cours » jusqu'à minuit, et le site affiche
  //    la nouvelle date de fin sans attendre. Utilisée : pas de suppression.
  await fiche.getByRole("button", { name: `Terminer ${PROMO} maintenant` }).click();
  await page.getByRole("button", { name: "Terminer maintenant", exact: true }).click();
  await expect(fiche.getByText(`Le ${jourMois(jourParis())} ${jourParis().slice(0, 4)}`.replace("1er ", "1 "))).toBeVisible();
  await expect(fiche.getByText("En cours")).toBeVisible();
  await expect(fiche.getByText("1 réservation")).toBeVisible();
  await expect(fiche.getByRole("button", { name: `Supprimer ${PROMO}` })).toHaveCount(0);

  await page.goto("/prestations");
  await expect(carteSoin(page).getByText(`${PROMO} · -20 % jusqu'au ${jourMois(jourParis())}`)).toBeVisible();
});
