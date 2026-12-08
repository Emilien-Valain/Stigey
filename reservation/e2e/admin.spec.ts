import { expect, test } from "@playwright/test";

// Couvre l'espace praticienne de bout en bout contre la vraie base de test
// (supabase/seed.sql fournit le compte praticienne et des réservations de
// démo). Nécessite `npm run db:test:start` au préalable.

test.describe.serial("espace praticienne", () => {
  test("connexion, qualification d'une réservation, ajout d'une prestation", async ({ page }) => {
    await page.goto("/admin");
    await page.getByLabel("Email").fill("praticienne@stigey.fr");
    await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
    await page.getByRole("button", { name: "Se connecter" }).click();

    await expect(page).toHaveURL(/\/admin\/aujourdhui/);
    await expect(page.getByRole("link", { name: "Aujourd'hui" })).toBeVisible();

    const nomTest = `Soin test e2e ${Date.now()}`;
    await page.goto("/admin/prestations");
    await page.getByRole("button", { name: "Ajouter une prestation à Nos soins" }).click();
    await page.getByLabel("Nom", { exact: true }).fill(nomTest);
    await page.getByLabel("Durée (minutes)").fill("30");
    await page.getByLabel("Prix (€)").fill("20");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText(nomTest)).toBeVisible();

    // Nettoyage : une prestation créée par un test ne doit pas s'accumuler
    // d'un run à l'autre (la base de test n'est pas réinitialisée ici).
    const carte = page
      .locator("div")
      .filter({ hasText: nomTest })
      .filter({ has: page.getByRole("button", { name: "Supprimer" }) })
      .last();
    await carte.getByRole("button", { name: "Supprimer", exact: true }).click();
    await page.getByRole("button", { name: "Supprimer", exact: true }).last().click();
    await expect(page.getByText(nomTest)).toHaveCount(0);

    await page.goto("/admin/disponibilites");
    await expect(page.getByRole("heading", { name: "Disponibilités récurrentes" })).toBeVisible();
    await expect(page.getByText("Mardi")).toBeVisible();

    await page.goto("/admin/reglages");
    await expect(page.getByRole("heading", { name: "Battement" })).toBeVisible();
  });

  test("visiteur non connecté redirigé vers la connexion", async ({ page }) => {
    await page.goto("/admin/reservations");
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  });

  test("catégories : créer, ranger un soin en valeur, réordonner, refuser la suppression d'une catégorie non vide", async ({
    page,
  }) => {
    await page.goto("/admin");
    await page.getByLabel("Email").fill("praticienne@stigey.fr");
    await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(/\/admin\/aujourdhui/);

    const categorie = `Cat e2e ${Date.now()}`;
    const soin = `Soin e2e ${Date.now()}`;
    const titres = () => page.locator("section[aria-label] > div > h2").allTextContents();

    await page.goto("/admin/prestations");
    await page.getByRole("button", { name: "Ajouter une catégorie" }).click();
    await page.getByLabel("Nom de la catégorie").fill(categorie);
    await page.getByRole("button", { name: "Enregistrer" }).click();
    // Une nouvelle catégorie se place en dernier.
    await expect.poll(async () => (await titres()).at(-1)).toBe(categorie);

    await page.getByRole("button", { name: `Ajouter une prestation à ${categorie}` }).click();
    await page.getByLabel("Nom", { exact: true }).fill(soin);
    await page.getByLabel("Mettre ce soin en valeur sur le site").check();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText(soin)).toBeVisible();

    // Réordonner : la catégorie remonte d'un cran.
    const avant = (await titres()).indexOf(categorie);
    await page.getByRole("button", { name: `Monter la catégorie ${categorie}` }).click();
    await expect.poll(async () => (await titres()).indexOf(categorie)).toBe(avant - 1);

    // Site public : la catégorie et son soin en valeur apparaissent.
    await page.goto("/prestations");
    await expect(page.getByRole("heading", { name: categorie })).toBeVisible();
    await expect(page.getByRole("heading", { name: soin })).toBeVisible();
    await expect(page.getByText("Coup de cœur").first()).toBeVisible();

    // Règle : une catégorie qui contient un soin actif ne peut pas être supprimée.
    await page.goto("/admin/prestations");
    await page.getByRole("button", { name: `Supprimer la catégorie ${categorie}` }).click();
    await page.getByRole("button", { name: "Supprimer la catégorie", exact: true }).click();
    await expect(page.getByText("contient encore des soins")).toBeVisible();
    await page.getByRole("button", { name: "Retour" }).click();

    // Nettoyage : soin d'abord, puis catégorie désormais vide.
    const carte = page
      .locator("div")
      .filter({ hasText: soin })
      .filter({ has: page.getByRole("button", { name: "Supprimer", exact: true }) })
      .last();
    await carte.getByRole("button", { name: "Supprimer", exact: true }).click();
    await page.getByRole("button", { name: "Supprimer", exact: true }).last().click();
    await expect(page.getByText(soin)).toHaveCount(0);

    await page.getByRole("button", { name: `Supprimer la catégorie ${categorie}` }).click();
    await page.getByRole("button", { name: "Supprimer la catégorie", exact: true }).click();
    await expect(page.getByRole("heading", { name: categorie })).toHaveCount(0);
  });
  test("cartes cadeaux : la liste montre les cartes du seed, filtre, recherche et PDF", async ({
    page,
  }) => {
    await page.goto("/admin");
    await page.getByLabel("Email").fill("praticienne@stigey.fr");
    await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(/\/admin\/aujourdhui/);

    await page.getByRole("link", { name: "Cartes cadeaux" }).click();
    await expect(page.getByRole("heading", { name: "Cartes cadeaux" })).toBeVisible();

    // supabase/seed.sql : une valide en ligne, une valide au salon, une
    // utilisée, une expirée.
    const numero = (n: string) => page.getByText(n, { exact: true }).filter({ visible: true });
    for (const n of ["STG-7K4P", "STG-M3QX", "STG-R8HD", "STG-W2ZB"]) {
      await expect(numero(n)).toBeVisible();
    }

    await page.getByRole("button", { name: "Expirée", exact: true }).click();
    await expect(numero("STG-W2ZB")).toBeVisible();
    await expect(numero("STG-7K4P")).toHaveCount(0);

    await page.getByRole("button", { name: "Toutes", exact: true }).click();
    await page.getByPlaceholder("Numéro ou nom…").fill("aminata");
    await expect(numero("STG-7K4P")).toBeVisible();
    await expect(numero("STG-M3QX")).toHaveCount(0);

    await page.getByRole("button", { name: "Détail de la carte STG-7K4P" }).click();
    await expect(page.getByText("Aminata Koné").filter({ visible: true }).first()).toBeVisible();
    const pdf = page.getByRole("link", { name: "Télécharger le PDF" });
    const reponse = await page.request.get((await pdf.getAttribute("href"))!);
    expect(reponse.status()).toBe(200);
    expect(reponse.headers()["content-type"]).toBe("application/pdf");
  });

  test("nouvelle réservation au téléphone, sans email (ADR-0012)", async ({ page }) => {
    await page.goto("/admin");
    await page.getByLabel("Email").fill("praticienne@stigey.fr");
    await page.getByPlaceholder("••••••••").fill("stigey-dev-2026");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(/\/admin\/aujourdhui/);

    const client = `Client e2e ${Date.now()}`;
    await page.goto("/admin/reservations");
    await page.getByRole("button", { name: "Nouvelle réservation" }).click();
    // Le libellé d'un <select> inclut ses options : on vise le formulaire de la
    // modale pour ne pas attraper le filtre « Tous les soins ».
    const formulaire = page.locator("form");
    await formulaire.getByLabel("Soin").selectOption({ label: "Diagnostic du cuir chevelu — 1 h · 40 €" });
    // Un mardi lointain (ouvert dans le seed) : aucun autre test ne l'occupe.
    await formulaire.getByLabel("Jour").fill("2095-06-07");
    const creneaux = page.getByRole("group", { name: "Créneaux libres" });
    await creneaux.getByRole("button").first().click();
    await formulaire.getByLabel("Nom du client").fill(client);
    await formulaire.getByLabel("Téléphone").fill("06 00 00 00 01");
    await page.getByRole("button", { name: "Créer la réservation" }).click();
    await expect(page.getByRole("status")).toContainText("prévenir le client par téléphone");
    await page.getByRole("button", { name: "Fermer" }).click();

    await page.getByPlaceholder("Nom, email, téléphone, carte…").fill(client);
    await expect(page.getByText("1 réservation")).toBeVisible();
    await expect(page.getByText("Sans email").filter({ visible: true }).first()).toBeVisible();
    await page.getByLabel("Origine").selectOption("site");
    await expect(page.getByText("0 réservation")).toBeVisible();
    await page.getByLabel("Origine").selectOption("salon");
    await expect(page.getByText("1 réservation")).toBeVisible();

    // Nettoyage : l'Annulation libère le Créneau pour le run suivant.
    await page.getByRole("button", { name: "Annuler" }).filter({ visible: true }).first().click();
    await expect(page.getByText("Pas d'email : prévenez-la par téléphone.")).toBeVisible();
    await page.getByRole("button", { name: "Confirmer l'annulation" }).click();
    await expect(page.getByText("Annulée", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  });
});
