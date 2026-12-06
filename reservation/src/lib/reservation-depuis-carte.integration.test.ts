// Réservation créée depuis une Carte cadeau (ADR-0011, plan T8) : règles
// portées par la base — creer_reservation_depuis_carte() fige durée, prix et
// Variante de la carte, refuse une carte indisponible ou une date au-delà de
// la validité, garde la contrainte d'exclusion (ADR-0001) ; un remboursement
// est refusé tant qu'une Réservation active est liée. Concurrence prouvée avec
// deux connexions séparées (verrou sur la carte).
// Test d'intégration contre le vrai Postgres de test local
// (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
// Base partagée et connexions concurrentes : pas de transaction englobante,
// chaque test crée ses propres données (dates de 2098 réservées à ce fichier)
// et tout est supprimé à la fin.
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";

let admin: Client; // postgres : préparation et nettoyage
let praticienne: Client; // rôle authenticated, comme la session de l'admin
let categorieId: string;
let prestationId: string;
let varianteId: string;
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
    `insert into categories_prestations (nom) values ('Test réservation carte') returning id`,
  );
  categorieId = cat.rows[0].id;
  // Prestation à 60 min / 50 € : la carte, elle, porte 90 min / 72 €.
  const presta = await admin.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa T8', 60, 5000, $1) returning id`,
    [categorieId],
  );
  prestationId = presta.rows[0].id;
  const variante = await admin.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes)
     values ($1, 'Ritual', 45, 4000) returning id`,
    [prestationId],
  );
  varianteId = variante.rows[0].id;
});

afterAll(async () => {
  await admin.query(`delete from reservations where carte_cadeau_id = any($1)`, [cartes]);
  await admin.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await admin.query(`delete from cartes_cadeaux where id = any($1)`, [cartes]);
  await admin.query(`delete from variantes_prestations where prestation_id = $1`, [prestationId]);
  await admin.query(`delete from prestations where id = $1`, [prestationId]);
  await admin.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await Promise.all(connexions.map((c) => c.end()));
});

// Les réservations d'un test ne doivent pas gêner le suivant (créneaux).
afterEach(async () => {
  await admin.query(`delete from reservations where carte_cadeau_id = any($1)`, [cartes]);
  await admin.query(`delete from reservations where prestation_id = $1`, [prestationId]);
});

async function creerCarte({
  valableJusquAu = "date '2098-12-31'",
  remboursee = false,
  avecVariante = false,
} = {}): Promise<string> {
  const { rows } = await admin.query(
    `insert into cartes_cadeaux (prestation_id, variante_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine, remboursee)
     values ($1, $2, 'Head spa T8', 90, 7200, 'Paul Durand', 'Léa Durand', 'Paul',
       ${valableJusquAu}, 'salon', $3)
     returning id`,
    [prestationId, avecVariante ? varianteId : null, remboursee],
  );
  cartes.push(rows[0].id);
  return rows[0].id as string;
}

function reserver(client: Client, carteId: string, jour: string, heure = "10:00") {
  return client.query(
    `select * from creer_reservation_depuis_carte($1, $2, $3, $4, 'Léa Durand', 'lea@test.fr', '06 11 22 33 44')`,
    [carteId, PRATICIENNE_ID, jour, heure],
  );
}

async function etat(carteId: string): Promise<string> {
  const { rows } = await admin.query(`select etat from cartes_cadeaux_etat where id = $1`, [carteId]);
  return rows[0].etat;
}

// Vrai si la promesse est encore en attente après `ms` (bloquée sur un verrou).
async function enAttente(promesse: Promise<unknown>, ms = 300): Promise<boolean> {
  const marqueur = Symbol("attente");
  const gagnant = await Promise.race([
    promesse.then(
      () => null,
      () => null,
    ),
    new Promise((resolve) => setTimeout(() => resolve(marqueur), ms)),
  ]);
  return gagnant === marqueur;
}

describe("creer_reservation_depuis_carte()", () => {
  it("crée la Réservation avec la durée, le prix et la carte figés ; la carte passe à utilisee", async () => {
    const carteId = await creerCarte();

    const { rows } = await reserver(praticienne, carteId, "2098-04-01", "10:00");

    expect(rows[0]).toMatchObject({
      carte_cadeau_id: carteId,
      prestation_id: prestationId,
      praticienne_id: PRATICIENNE_ID,
      heure_debut: "10:00:00",
      heure_fin: "11:30:00", // 90 min de la carte, pas les 60 de la Prestation
      prix_centimes: 7200,
      statut: "confirmee",
      nom: "Léa Durand",
      email: "lea@test.fr",
      telephone: "06 11 22 33 44",
      variante_id: null,
    });
    expect(await etat(carteId)).toBe("utilisee");
  });

  it("fige la Variante de la carte (id et nom), même si la Variante est désactivée", async () => {
    const carteId = await creerCarte({ avecVariante: true });
    await admin.query(`update variantes_prestations set actif = false where id = $1`, [varianteId]);
    try {
      const { rows } = await reserver(praticienne, carteId, "2098-04-02");
      expect(rows[0]).toMatchObject({
        variante_id: varianteId,
        variante_nom: "Ritual",
        heure_fin: "11:30:00",
      });
    } finally {
      await admin.query(`update variantes_prestations set actif = true where id = $1`, [varianteId]);
    }
  });

  it("refuse une seconde Réservation avec la même carte", async () => {
    const carteId = await creerCarte();
    await reserver(praticienne, carteId, "2098-04-03", "10:00");

    await expect(reserver(praticienne, carteId, "2098-04-03", "15:00")).rejects.toThrow(
      /carte_indisponible/,
    );
  });

  it("deux créations simultanées avec la même carte : une seule réussit", async () => {
    const carteId = await creerCarte();
    const a = await connecter();
    const b = await connecter();

    await a.query("begin");
    await reserver(a, carteId, "2098-04-04", "10:00");
    // B vise un autre créneau : seul le verrou de la carte peut l'arrêter.
    const creationB = reserver(b, carteId, "2098-04-04", "15:00");
    const issueB = creationB.then(
      () => "ok",
      (e: Error) => e.message,
    );

    expect(await enAttente(creationB)).toBe(true);
    await a.query("commit");

    expect(await issueB).toMatch(/carte_indisponible/);
    const { rows } = await admin.query(
      `select count(*)::int as n from reservations where carte_cadeau_id = $1`,
      [carteId],
    );
    expect(rows[0].n).toBe(1);
  });

  it("deux créations lancées en même temps (sans ordre imposé) : une seule passe", async () => {
    const carteId = await creerCarte();
    const a = await connecter();
    const b = await connecter();

    const issues = await Promise.allSettled([
      reserver(a, carteId, "2098-04-05", "10:00"),
      reserver(b, carteId, "2098-04-05", "15:00"),
    ]);

    expect(issues.filter((i) => i.status === "fulfilled")).toHaveLength(1);
    const refus = issues.find((i) => i.status === "rejected") as PromiseRejectedResult;
    expect(refus.reason.message).toMatch(/carte_indisponible/);
  });

  it("refuse une date au-delà de la fin de validité, accepte le dernier jour", async () => {
    const carteId = await creerCarte({ valableJusquAu: "date '2098-04-10'" });

    await expect(reserver(praticienne, carteId, "2098-04-11")).rejects.toThrow(
      /carte_expiree_a_cette_date/,
    );
    await expect(reserver(praticienne, carteId, "2098-04-10")).resolves.toBeTruthy();
  });

  it("refuse une carte remboursée", async () => {
    const carteId = await creerCarte({ remboursee: true });
    await expect(reserver(praticienne, carteId, "2098-04-12")).rejects.toThrow(/carte_indisponible/);
  });

  it("refuse une carte expirée (date du jour à Paris passée)", async () => {
    const carteId = await creerCarte({
      valableJusquAu: "(now() at time zone 'Europe/Paris')::date - 1",
    });
    await expect(reserver(praticienne, carteId, "2098-04-13")).rejects.toThrow(/carte_indisponible/);
  });

  it("refuse une carte inconnue", async () => {
    await expect(
      reserver(praticienne, "00000000-0000-4000-8000-000000000000", "2098-04-13"),
    ).rejects.toThrow(/carte_introuvable/);
  });

  it("refuse des coordonnées incomplètes", async () => {
    const carteId = await creerCarte();
    await expect(
      praticienne.query(
        `select * from creer_reservation_depuis_carte($1, $2, '2098-04-14', '10:00', '  ', 'lea@test.fr', null)`,
        [carteId, PRATICIENNE_ID],
      ),
    ).rejects.toThrow(/coordonnees_incompletes/);
  });

  it("un Créneau déjà pris donne 23P01 (contrainte d'exclusion, ADR-0001)", async () => {
    await admin.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin)
       values ($1, $2, 'Autre', 'autre@test.fr', '2098-04-15', '11:00', '12:00')`,
      [PRATICIENNE_ID, prestationId],
    );
    const carteId = await creerCarte();

    await expect(reserver(praticienne, carteId, "2098-04-15", "10:00")).rejects.toMatchObject({
      code: "23P01",
    });
    expect(await etat(carteId)).toBe("valide");
  });

  it("n'est pas appelable par le public (anon)", async () => {
    const carteId = await creerCarte();
    const anon = await connecter("anon");
    await expect(reserver(anon, carteId, "2098-04-16")).rejects.toThrow(/permission denied/);
  });
});

describe("l'état de la carte suit la Réservation (rien à coder côté action)", () => {
  it("Annulation : la carte redevient valide et peut resservir", async () => {
    const carteId = await creerCarte();
    const { rows } = await reserver(praticienne, carteId, "2098-04-17", "10:00");
    await praticienne.query(`update reservations set statut = 'annulee' where id = $1`, [rows[0].id]);

    expect(await etat(carteId)).toBe("valide");
    await expect(reserver(praticienne, carteId, "2098-04-17", "10:00")).resolves.toBeTruthy();
    expect(await etat(carteId)).toBe("utilisee");
  });

  it("No-show : la carte reste utilisee et ne resert pas", async () => {
    const carteId = await creerCarte();
    const { rows } = await reserver(praticienne, carteId, "2098-04-18");
    await praticienne.query(`update reservations set statut = 'no_show' where id = $1`, [rows[0].id]);

    expect(await etat(carteId)).toBe("utilisee");
    await expect(reserver(praticienne, carteId, "2098-04-19")).rejects.toThrow(/carte_indisponible/);
  });

  it("Honorée et Report : la carte reste utilisee", async () => {
    const carteId = await creerCarte();
    const { rows } = await reserver(praticienne, carteId, "2098-04-20");
    await praticienne.query(
      `update reservations set jour = '2098-04-21', heure_debut = '14:00', heure_fin = '15:30' where id = $1`,
      [rows[0].id],
    );
    expect(await etat(carteId)).toBe("utilisee");
    await praticienne.query(`update reservations set statut = 'honoree' where id = $1`, [rows[0].id]);
    expect(await etat(carteId)).toBe("utilisee");
  });
});

describe("remboursement d'une carte liée à une Réservation active", () => {
  it("est refusé par la base (carte_utilisee), même par une écriture directe", async () => {
    const carteId = await creerCarte();
    await reserver(praticienne, carteId, "2098-04-22");

    await expect(
      praticienne.query(`update cartes_cadeaux set remboursee = true where id = $1`, [carteId]),
    ).rejects.toThrow(/carte_utilisee/);
    expect(await etat(carteId)).toBe("utilisee");
  });

  it("reste possible après Annulation de la Réservation", async () => {
    const carteId = await creerCarte();
    const { rows } = await reserver(praticienne, carteId, "2098-04-23");
    await praticienne.query(`update reservations set statut = 'annulee' where id = $1`, [rows[0].id]);

    await praticienne.query(`update cartes_cadeaux set remboursee = true where id = $1`, [carteId]);
    expect(await etat(carteId)).toBe("remboursee");
  });

  it("n'empêche pas les autres modifications d'une carte utilisée", async () => {
    const carteId = await creerCarte();
    await reserver(praticienne, carteId, "2098-04-24");

    await expect(
      praticienne.query(`update cartes_cadeaux set acheteur_email = 'paul@test.fr' where id = $1`, [
        carteId,
      ]),
    ).resolves.toBeTruthy();
  });

  it("course : remboursement pendant une création en cours -> le remboursement échoue", async () => {
    const carteId = await creerCarte();
    const a = await connecter();
    const b = await connecter();

    await a.query("begin");
    await reserver(a, carteId, "2098-04-25");
    const remboursement = b.query(`update cartes_cadeaux set remboursee = true where id = $1`, [
      carteId,
    ]);
    const issue = remboursement.then(
      () => "ok",
      (e: Error) => e.message,
    );
    expect(await enAttente(remboursement)).toBe(true);
    await a.query("commit");

    expect(await issue).toMatch(/carte_utilisee/);
    expect(await etat(carteId)).toBe("utilisee");
  });

  it("course : création pendant un remboursement en cours -> la création échoue", async () => {
    const carteId = await creerCarte();
    const a = await connecter();
    const b = await connecter();

    await a.query("begin");
    await a.query(`update cartes_cadeaux set remboursee = true where id = $1`, [carteId]);
    const creation = reserver(b, carteId, "2098-04-26");
    const issue = creation.then(
      () => "ok",
      (e: Error) => e.message,
    );
    expect(await enAttente(creation)).toBe(true);
    await a.query("commit");

    expect(await issue).toMatch(/carte_indisponible/);
    expect(await etat(carteId)).toBe("remboursee");
  });
});
