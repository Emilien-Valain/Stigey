// Réservation créée par la praticienne depuis l'admin (ADR-0012, plan T1) :
// creer_reservation_admin() reprend les règles Prestation/Variante du site,
// accepte un email absent (au moins un email ou un téléphone), refuse un jour
// passé et marque l'Origine `salon`. Le site public garde l'email obligatoire.
// Test d'intégration contre le vrai Postgres de test local
// (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
// Base partagée : dates de 2097 réservées à ce fichier, données supprimées à la fin.
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";

let admin: Client; // postgres : préparation et nettoyage
let praticienne: Client; // rôle authenticated, comme la session de l'admin
let categorieId: string;
let prestationId: string; // sans Variante, 60 min / 50 €
let prestationVariantesId: string;
let varianteId: string; // 90 min / 70 €
let varianteInactiveId: string;
let prestationInactiveId: string;
const cartes: string[] = [];
const connexions: Client[] = [];

async function connecter(role: "authenticated" | "anon" | null = "authenticated"): Promise<Client> {
  const client = new Client({ connectionString: CONNECTION_STRING });
  await client.connect();
  if (role) await client.query(`set role ${role}`);
  connexions.push(client);
  return client;
}

beforeAll(async () => {
  admin = await connecter(null);
  praticienne = await connecter();

  const cat = await admin.query(
    `insert into categories_prestations (nom) values ('Test réservation admin') returning id`,
  );
  categorieId = cat.rows[0].id;
  const presta = await admin.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Diagnostic admin', 60, 5000, $1) returning id`,
    [categorieId],
  );
  prestationId = presta.rows[0].id;
  const avecVariantes = await admin.query(
    `insert into prestations (nom, categorie_id) values ('Coiffage admin', $1) returning id`,
    [categorieId],
  );
  prestationVariantesId = avecVariantes.rows[0].id;
  const v = await admin.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes)
     values ($1, 'Tresses', 90, 7000), ($1, 'Chignon', 60, 4000) returning id`,
    [prestationVariantesId],
  );
  varianteId = v.rows[0].id;
  varianteInactiveId = v.rows[1].id;
  await admin.query(`update variantes_prestations set actif = false where id = $1`, [
    varianteInactiveId,
  ]);
  // Deux Variantes actives minimum : on en ajoute une pour garder la règle.
  await admin.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes)
     values ($1, 'Brushing', 45, 3000)`,
    [prestationVariantesId],
  );
  const inactive = await admin.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id, actif)
     values ('Ancien soin admin', 60, 5000, $1, false) returning id`,
    [categorieId],
  );
  prestationInactiveId = inactive.rows[0].id;
});

const prestations = () => [prestationId, prestationVariantesId, prestationInactiveId];

afterAll(async () => {
  await admin.query(`delete from reservations where prestation_id = any($1)`, [prestations()]);
  await admin.query(`delete from cartes_cadeaux where id = any($1)`, [cartes]);
  await admin.query(`delete from variantes_prestations where prestation_id = any($1)`, [
    prestations(),
  ]);
  await admin.query(`delete from prestations where id = any($1)`, [prestations()]);
  await admin.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await Promise.all(connexions.map((c) => c.end()));
});

afterEach(async () => {
  await admin.query(`delete from reservations where prestation_id = any($1)`, [prestations()]);
});

type Saisie = {
  prestation?: string;
  variante?: string | null;
  jour?: string;
  heure?: string;
  nom?: string;
  email?: string | null;
  telephone?: string | null;
};

function creer(client: Client, s: Saisie = {}) {
  return client.query(
    `select * from creer_reservation_admin($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      s.prestation ?? prestationId,
      s.variante ?? null,
      PRATICIENNE_ID,
      s.jour ?? "2097-03-10",
      s.heure ?? "10:00",
      s.nom ?? "Léa Durand",
      s.email === undefined ? "lea@test.fr" : s.email,
      s.telephone === undefined ? "06 11 22 33 44" : s.telephone,
    ],
  );
}

describe("creer_reservation_admin()", () => {
  it("crée une Réservation au prix et à la durée du catalogue, Origine salon", async () => {
    const { rows } = await creer(praticienne);
    expect(rows[0]).toMatchObject({
      prestation_id: prestationId,
      heure_debut: "10:00:00",
      heure_fin: "11:00:00",
      prix_centimes: 5000,
      email: "lea@test.fr",
      statut: "confirmee",
      origine: "salon",
    });
  });

  it("fige la Variante choisie (nom, durée, prix)", async () => {
    const { rows } = await creer(praticienne, {
      prestation: prestationVariantesId,
      variante: varianteId,
    });
    expect(rows[0]).toMatchObject({
      variante_id: varianteId,
      variante_nom: "Tresses",
      heure_fin: "11:30:00",
      prix_centimes: 7000,
    });
  });

  it("accepte un client sans email s'il a un téléphone", async () => {
    const { rows } = await creer(praticienne, { email: null });
    expect(rows[0].email).toBeNull();
    expect(rows[0].telephone).toBe("06 11 22 33 44");
  });

  it("stocke un email ou un téléphone vide comme null", async () => {
    const { rows } = await creer(praticienne, { email: "  ", telephone: "06 11 22 33 44" });
    expect(rows[0].email).toBeNull();
    const { rows: autres } = await creer(praticienne, {
      jour: "2097-03-11",
      email: "lea@test.fr",
      telephone: " ",
    });
    expect(autres[0].telephone).toBeNull();
  });

  it("accepte un client sans téléphone s'il a un email", async () => {
    const { rows } = await creer(praticienne, { telephone: null });
    expect(rows[0].telephone).toBeNull();
  });

  it("refuse un client sans email ni téléphone", async () => {
    await expect(creer(praticienne, { email: "", telephone: null })).rejects.toThrow(
      /contact_manquant/,
    );
  });

  it("refuse un nom vide", async () => {
    await expect(creer(praticienne, { nom: "  " })).rejects.toThrow(/coordonnees_incompletes/);
  });

  it("refuse un email au mauvais format", async () => {
    await expect(creer(praticienne, { email: "pas-un-email" })).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("refuse une Prestation inactive", async () => {
    await expect(creer(praticienne, { prestation: prestationInactiveId })).rejects.toThrow(
      /prestation_introuvable/,
    );
  });

  it("refuse une Variante manquante, inactive ou en trop", async () => {
    await expect(creer(praticienne, { prestation: prestationVariantesId })).rejects.toThrow(
      /variante_invalide/,
    );
    await expect(
      creer(praticienne, { prestation: prestationVariantesId, variante: varianteInactiveId }),
    ).rejects.toThrow(/variante_invalide/);
    await expect(creer(praticienne, { variante: varianteId })).rejects.toThrow(/variante_invalide/);
  });

  it("refuse un jour passé (heure de Paris)", async () => {
    await expect(creer(praticienne, { jour: "2020-01-06" })).rejects.toThrow(/jour_passe/);
  });

  it("un Créneau déjà pris donne 23P01 (contrainte d'exclusion, ADR-0001)", async () => {
    await creer(praticienne);
    await expect(creer(praticienne, { heure: "10:30" })).rejects.toMatchObject({ code: "23P01" });
  });

  it("n'est pas appelable par le public (anon)", async () => {
    const anon = await connecter("anon");
    await expect(creer(anon)).rejects.toThrow(/permission denied/);
  });
});

describe("règles de la table reservations", () => {
  it("refuse une ligne sans email ni téléphone, même par une écriture directe", async () => {
    await expect(
      admin.query(
        `insert into reservations (praticienne_id, prestation_id, nom, jour, heure_debut, heure_fin)
         values ($1, $2, 'Sans contact', '2097-03-12', '10:00', '11:00')`,
        [PRATICIENNE_ID, prestationId],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("le site public reste sur Origine site et exige toujours l'email", async () => {
    const { rows } = await admin.query(
      `select * from creer_reservation($1, $2, '${jourDeTest(61)}', '10:00', 'Léa', 'lea@test.fr', null)`,
      [prestationId, PRATICIENNE_ID],
    );
    expect(rows[0].origine).toBe("site");
    await expect(
      admin.query(
        `select * from creer_reservation($1, $2, '${jourDeTest(62)}', '10:00', 'Léa', null, '06 00 00 00 00')`,
        [prestationId, PRATICIENNE_ID],
      ),
    ).rejects.toThrow(/coordonnees_incompletes/);
  });
});

describe("creer_reservation_depuis_carte() alignée (ADR-0012)", () => {
  async function creerCarte(): Promise<string> {
    const { rows } = await admin.query(
      `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
         acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
       values ($1, 'Diagnostic admin', 60, 5000, 'Paul', 'Léa', 'Paul', date '2097-12-31', 'salon')
       returning id`,
      [prestationId],
    );
    cartes.push(rows[0].id);
    return rows[0].id;
  }

  it("accepte un bénéficiaire sans email, Origine salon", async () => {
    const carteId = await creerCarte();
    const { rows } = await praticienne.query(
      `select * from creer_reservation_depuis_carte($1, $2, '2097-03-16', '10:00', 'Léa', null, '06 11 22 33 44')`,
      [carteId, PRATICIENNE_ID],
    );
    expect(rows[0].email).toBeNull();
    expect(rows[0].origine).toBe("salon");
  });

  it("refuse un bénéficiaire sans email ni téléphone", async () => {
    const carteId = await creerCarte();
    await expect(
      praticienne.query(
        `select * from creer_reservation_depuis_carte($1, $2, '2097-03-17', '10:00', 'Léa', '', null)`,
        [carteId, PRATICIENNE_ID],
      ),
    ).rejects.toThrow(/contact_manquant/);
  });
});
