// Code promo (CONTEXT.md : Code promo ; ADR-0016) : règles portées par la base —
// Promotion à code invisible sans le code, raisons de refus, plafond total,
// une fois par client (email ou téléphone), Annulation qui rend l'utilisation,
// meilleur pourcentage sans cumul, « Appliquer quand même » réservé à la
// praticienne, code unique et verrouillé après usage.
// Test d'intégration contre le vrai Postgres de test local
// (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
// Chaque test tourne dans sa propre transaction, annulée à la fin.
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const JOUR_SOIN = jourDeTest(73); // date de soin hors seed, dédiée à ce fichier
// Codes uniques par exécution : un code est unique en base, même expiré, et la
// praticienne a pu créer « NOEL20 » dans sa base locale.
const S = Math.random().toString(36).slice(2, 8).toUpperCase();
const NOEL20 = `NOEL20${S}`;

let client: Client;

beforeAll(async () => {
  client = new Client({ connectionString: CONNECTION_STRING });
  await client.connect();
});

afterAll(async () => {
  await client.end();
});

beforeEach(async () => {
  await client.query("BEGIN");
});

afterEach(async () => {
  await client.query("ROLLBACK");
});

type Role = "anon" | "authenticated" | "service_role";

async function commeRole<T>(role: Role, action: () => Promise<T>): Promise<T> {
  await client.query("savepoint role_test");
  await client.query(`set local role ${role}`);
  try {
    return await action();
  } catch (erreur) {
    await client.query("rollback to savepoint role_test");
    throw erreur;
  } finally {
    await client.query("reset role");
  }
}

async function jourParis(decalage = 0): Promise<string> {
  const { rows } = await client.query(
    `select ((now() at time zone 'Europe/Paris')::date + $1::int)::text as jour`,
    [decalage],
  );
  return rows[0].jour as string;
}

type Soins = { simple: string; autre: string };

async function creerSoins(): Promise<Soins> {
  const cat = await client.query(
    `insert into categories_prestations (nom) values ('Test codes promo') returning id`,
  );
  const categorieId = cat.rows[0].id as string;
  const simple = await client.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Diagnostic code', 60, 4000, $1) returning id`,
    [categorieId],
  );
  const autre = await client.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Massage code', 30, 5000, $1) returning id`,
    [categorieId],
  );
  return { simple: simple.rows[0].id, autre: autre.rows[0].id };
}

type DonneesPromotion = {
  id?: string;
  nom?: string;
  pourcentage?: number;
  debut?: string;
  fin?: string;
  prestation_ids?: string[];
  code?: string | null;
  plafond?: number | null;
  une_fois_par_client?: boolean;
};

async function enregistrer(donnees: DonneesPromotion) {
  const { rows } = await commeRole("authenticated", () =>
    client.query(`select * from enregistrer_promotion($1)`, [
      JSON.stringify({ nom: "Offre test", pourcentage: 20, ...donnees }),
    ]),
  );
  return rows[0] as { id: string; code: string | null; plafond: number | null; une_fois_par_client: boolean };
}

async function promoACode(soins: Soins, donnees: DonneesPromotion = {}) {
  return enregistrer({
    code: NOEL20,
    debut: await jourParis(-1),
    fin: await jourParis(1),
    prestation_ids: [soins.simple],
    ...donnees,
  });
}

type PrixAvecCode = {
  prix_centimes: number;
  prix_initial_centimes: number | null;
  promotion_id: string | null;
  pourcentage: number | null;
  code: string | null;
  refus: string | null;
};

async function prixAvecCode(
  prestationId: string,
  code: string | null,
  options: { email?: string; telephone?: string; forcer?: boolean; role?: Role } = {},
): Promise<PrixAvecCode> {
  const { rows } = await commeRole(options.role ?? "anon", () =>
    client.query(`select * from prix_avec_code(4000, $1, $2, $3, $4, $5)`, [
      prestationId,
      code,
      options.email ?? null,
      options.telephone ?? null,
      options.forcer ?? false,
    ]),
  );
  return rows[0] as PrixAvecCode;
}

async function reserver(
  prestationId: string,
  code: string | null,
  email = "lea@test.fr",
  heure = "10:00",
  telephone: string | null = null,
) {
  const { rows } = await commeRole("anon", () =>
    client.query(
      `select * from creer_reservation($1, $2, $3, $4, 'Léa', $5, $6, null, '{}'::jsonb, $7)`,
      [prestationId, PRATICIENNE_ID, JOUR_SOIN, heure, email, telephone, code],
    ),
  );
  return rows[0] as { id: string; prix_centimes: number; prix_initial_centimes: number | null; promotion_id: string | null };
}

async function erreurDe(action: () => Promise<unknown>): Promise<{ message: string; detail?: string }> {
  try {
    await action();
  } catch (e) {
    return e as { message: string; detail?: string };
  }
  throw new Error("aucune erreur levée");
}

describe("Promotion à code : invisible sans le code", () => {
  it("prix_du_jour et promotions_en_cours l'ignorent", async () => {
    const soins = await creerSoins();
    await promoACode(soins);

    const { rows: prix } = await commeRole("authenticated", () =>
      client.query(`select * from prix_du_jour(4000, $1)`, [soins.simple]),
    );
    expect(prix[0]).toMatchObject({ prix_centimes: 4000, promotion_id: null });

    const { rows: enCours } = await commeRole("anon", () =>
      client.query(`select * from promotions_en_cours() where prestation_id = $1`, [soins.simple]),
    );
    expect(enCours).toHaveLength(0);
  });

  it("anon ne la lit pas dans la table", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins);
    const { rows } = await commeRole("anon", () =>
      client.query(`select id from promotions where id = $1`, [promo.id]),
    );
    expect(rows).toHaveLength(0);
  });
});

describe("prix_avec_code()", () => {
  it("applique le pourcentage, insensible à la casse", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins);
    expect(await prixAvecCode(soins.simple, ` ${NOEL20.toLowerCase()} `)).toEqual({
      prix_centimes: 3200,
      prix_initial_centimes: 4000,
      promotion_id: promo.id,
      pourcentage: 20,
      code: NOEL20,
      refus: null,
    });
  });

  it("sans code : le prix du jour", async () => {
    const soins = await creerSoins();
    await promoACode(soins);
    expect(await prixAvecCode(soins.simple, null)).toMatchObject({ prix_centimes: 4000, refus: null });
  });

  it("donne la raison du refus", async () => {
    const soins = await creerSoins();
    await promoACode(soins);
    await promoACode(soins, { code: `FUTUR${S}`, debut: await jourParis(2), fin: await jourParis(5) });
    await promoACode(soins, { code: `PASSE${S}`, debut: await jourParis(-5), fin: await jourParis(-2) });

    expect((await prixAvecCode(soins.simple, `INCONNU${S}`)).refus).toBe("code_inconnu");
    expect((await prixAvecCode(soins.autre, NOEL20)).refus).toBe("code_hors_soin");
    expect((await prixAvecCode(soins.simple, `FUTUR${S}`)).refus).toBe("code_pas_commence");
    expect((await prixAvecCode(soins.simple, `PASSE${S}`)).refus).toBe("code_expire");
    expect((await prixAvecCode(soins.simple, `PASSE${S}`)).prix_centimes).toBe(4000);
  });

  it("refuse un code épuisé, et une Annulation rend l'utilisation", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { plafond: 1 });
    const resa = await reserver(soins.simple, NOEL20);

    expect((await prixAvecCode(soins.simple, NOEL20, { email: "autre@test.fr" })).refus).toBe("code_epuise");

    await client.query(`update reservations set statut = 'annulee' where id = $1`, [resa.id]);
    expect((await prixAvecCode(soins.simple, NOEL20, { email: "autre@test.fr" })).refus).toBeNull();
  });

  it("un No-show consomme l'utilisation", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { plafond: 1 });
    const resa = await reserver(soins.simple, NOEL20);
    await client.query(`update reservations set statut = 'no_show' where id = $1`, [resa.id]);
    expect((await prixAvecCode(soins.simple, NOEL20)).refus).toBe("code_epuise");
  });

  it("une fois par client : même email (casse ignorée) ou même téléphone", async () => {
    const soins = await creerSoins();
    await promoACode(soins);
    await reserver(soins.simple, NOEL20, "Lea@Test.fr", "10:00", "06 12 34 56 78");

    expect((await prixAvecCode(soins.simple, NOEL20, { email: "lea@test.fr" })).refus).toBe(
      "code_deja_utilise",
    );
    expect(
      (await prixAvecCode(soins.simple, NOEL20, { email: "x@test.fr", telephone: "+33 6 12 34 56 78" })).refus,
    ).toBe("code_deja_utilise");
    expect((await prixAvecCode(soins.simple, NOEL20, { email: "x@test.fr" })).refus).toBeNull();
  });

  it("sans « une fois par client », le même email réutilise le code", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { une_fois_par_client: false });
    await reserver(soins.simple, NOEL20);
    expect((await prixAvecCode(soins.simple, NOEL20, { email: "lea@test.fr" })).refus).toBeNull();
  });

  it("pas de cumul : la Promotion automatique meilleure l'emporte", async () => {
    const soins = await creerSoins();
    const auto = await enregistrer({
      pourcentage: 30,
      debut: await jourParis(-1),
      fin: await jourParis(1),
      prestation_ids: [soins.simple],
    });
    await promoACode(soins); // -20 %, chevauche l'automatique : autorisé
    expect(await prixAvecCode(soins.simple, NOEL20)).toMatchObject({
      prix_centimes: 2800,
      promotion_id: auto.id,
      refus: "offre_en_cours_meilleure",
    });
  });

  it("pas de cumul : le code meilleur remplace la Promotion automatique", async () => {
    const soins = await creerSoins();
    await enregistrer({
      pourcentage: 10,
      debut: await jourParis(-1),
      fin: await jourParis(1),
      prestation_ids: [soins.simple],
    });
    const promo = await promoACode(soins);
    expect(await prixAvecCode(soins.simple, NOEL20)).toMatchObject({
      prix_centimes: 3200,
      prix_initial_centimes: 4000,
      promotion_id: promo.id,
    });
  });

  it("« Appliquer quand même » : la praticienne passe outre, anon jamais", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { debut: await jourParis(-5), fin: await jourParis(-2) });

    expect((await prixAvecCode(soins.simple, NOEL20, { forcer: true })).refus).toBe("code_expire");
    expect(
      await prixAvecCode(soins.simple, NOEL20, { forcer: true, role: "authenticated" }),
    ).toMatchObject({ prix_centimes: 3200, refus: null });
    expect(
      (await prixAvecCode(soins.simple, `INCONNU${S}`, { forcer: true, role: "authenticated" })).refus,
    ).toBe("code_inconnu");
  });
});

describe("création avec un code", () => {
  it("creer_reservation (site) : prix réduit et promotion figés", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins);
    expect(await reserver(soins.simple, NOEL20.toLowerCase())).toMatchObject({
      prix_centimes: 3200,
      prix_initial_centimes: 4000,
      promotion_id: promo.id,
    });
  });

  it("creer_reservation (site) : un code refusé bloque, avec la raison", async () => {
    const soins = await creerSoins();
    await promoACode(soins);
    await reserver(soins.simple, NOEL20);
    const erreur = await erreurDe(() => reserver(soins.simple, NOEL20, "lea@test.fr", "14:00"));
    expect(erreur.message).toBe("code_promo_refuse");
    expect(erreur.detail).toBe("code_deja_utilise");
  });

  it("creer_reservation_admin : « Appliquer quand même » sur un code épuisé", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins, { plafond: 1 });
    await reserver(soins.simple, NOEL20);

    const appel = (forcer: boolean) =>
      commeRole("authenticated", () =>
        client.query(
          `select * from creer_reservation_admin($1, null, $2, $3, '14:00', 'Paul', null, '0700000000', '{}'::jsonb, $5, $4)`,
          [soins.simple, PRATICIENNE_ID, JOUR_SOIN, forcer, NOEL20],
        ),
      );
    expect((await erreurDe(() => appel(false))).detail).toBe("code_epuise");
    const { rows } = await appel(true);
    expect(rows[0]).toMatchObject({ prix_centimes: 3200, promotion_id: promo.id });
  });

  it("creer_carte_salon : prix réduit ; une carte remboursée rend l'utilisation", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins, { plafond: 1 });
    const { rows } = await commeRole("authenticated", () =>
      client.query(
        `select * from creer_carte_salon($1, null, 'Paul', 'paul@test.fr', null, 'Léa', 'Paul', $2)`,
        [soins.simple, NOEL20],
      ),
    );
    expect(rows[0]).toMatchObject({ prix_centimes: 3200, promotion_id: promo.id });
    expect((await prixAvecCode(soins.simple, NOEL20)).refus).toBe("code_epuise");

    await client.query(`update cartes_cadeaux set remboursee = true where id = $1`, [rows[0].id]);
    expect((await prixAvecCode(soins.simple, NOEL20)).refus).toBeNull();
  });
});

describe("enregistrer_promotion() avec un code", () => {
  it("met le code en majuscules", async () => {
    const soins = await creerSoins();
    expect((await promoACode(soins, { code: NOEL20.toLowerCase() })).code).toBe(NOEL20);
  });

  it("refuse un code déjà pris, casse ignorée, même expiré", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { debut: await jourParis(-5), fin: await jourParis(-2) });
    const erreur = await erreurDe(() => promoACode(soins, { code: NOEL20.toLowerCase() }));
    expect(erreur.message).toBe("code_promo_deja_pris");
  });

  it("refuse un code mal formé", async () => {
    const soins = await creerSoins();
    expect((await erreurDe(() => promoACode(soins, { code: "NO EL" }))).message).toBe("code_promo_invalide");
  });

  it("verrouille le code une fois utilisé, le reste reste modifiable", async () => {
    const soins = await creerSoins();
    const promo = await promoACode(soins);
    await reserver(soins.simple, NOEL20);
    const base = {
      id: promo.id,
      debut: await jourParis(-1),
      fin: await jourParis(1),
      prestation_ids: [soins.simple],
    };

    expect((await erreurDe(() => enregistrer({ ...base, code: `NOEL25${S}` }))).message).toBe(
      "code_promo_verrouille",
    );
    expect((await enregistrer({ ...base, code: NOEL20, pourcentage: 25, plafond: 50 })).plafond).toBe(50);
  });

  it("deux codes peuvent viser le même soin aux mêmes dates", async () => {
    const soins = await creerSoins();
    await promoACode(soins, { code: `INSTA${S}` });
    await expect(promoACode(soins, { code: `NEWS${S}` })).resolves.toBeTruthy();
  });

  it("retirer le code d'une Promotion revérifie le chevauchement", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: await jourParis(-1), fin: await jourParis(1), prestation_ids: [soins.simple] });
    const promo = await promoACode(soins);
    const debut = await jourParis(-1);
    const fin = await jourParis(1);
    const erreur = await erreurDe(() =>
      enregistrer({ id: promo.id, code: null, debut, fin, prestation_ids: [soins.simple] }),
    );
    expect(erreur.message).toBe("promotion_chevauchement");
  });
});
