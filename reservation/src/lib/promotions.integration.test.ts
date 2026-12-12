// Promotion (CONTEXT.md : Promotion ; ADR-0013) : règles portées par la base —
// prix du jour calculé à un seul endroit (prix_du_jour), arrondi à l'euro
// inférieur, bornes incluses au jour de Paris, pas de chevauchement par
// Prestation, prix figé sur la Réservation et la Carte cadeau, suppression
// refusée si utilisée, lecture publique limitée aux promotions en cours.
// Test d'intégration contre le vrai Postgres de test local
// (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
// Chaque test tourne dans sa propre transaction, annulée à la fin : la base
// partagée n'est jamais modifiée.
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prixReduitCentimes } from "@/lib/promotion/types";
import { jourDeTest } from "@/lib/jour-de-test";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const JOUR_SOIN = jourDeTest(43); // date de soin hors seed, dédiée à ce fichier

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
  // SAVEPOINT : un échec attendu sous un rôle ne doit pas casser la transaction.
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

// Jour de Paris décalé de n jours, au format "YYYY-MM-DD".
async function jourParis(decalage = 0): Promise<string> {
  const { rows } = await client.query(
    `select ((now() at time zone 'Europe/Paris')::date + $1::int)::text as jour`,
    [decalage],
  );
  return rows[0].jour as string;
}

type Soins = {
  simple: string; // 60 min / 45 €
  autre: string; // 30 min / 40 €
  variantes: string; // Variantes 70 € et 30 €
  variante70: string;
  variante30: string;
};

async function creerSoins(): Promise<Soins> {
  const cat = await client.query(
    `insert into categories_prestations (nom) values ('Test promotions') returning id`,
  );
  const categorieId = cat.rows[0].id as string;
  const simple = await client.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Diagnostic promo', 60, 4500, $1) returning id`,
    [categorieId],
  );
  const autre = await client.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Massage promo', 30, 4000, $1) returning id`,
    [categorieId],
  );
  const avecVariantes = await client.query(
    `insert into prestations (nom, categorie_id) values ('Coiffage promo', $1) returning id`,
    [categorieId],
  );
  const v = await client.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes)
     values ($1, 'Tresses', 90, 7000), ($1, 'Brushing', 45, 3000) returning id`,
    [avecVariantes.rows[0].id],
  );
  return {
    simple: simple.rows[0].id,
    autre: autre.rows[0].id,
    variantes: avecVariantes.rows[0].id,
    variante70: v.rows[0].id,
    variante30: v.rows[1].id,
  };
}

type DonneesPromotion = {
  id?: string;
  nom?: string;
  nom_public?: boolean;
  pourcentage?: number;
  debut?: string;
  fin?: string;
  prestation_ids?: string[];
};

async function enregistrer(donnees: DonneesPromotion, role: Role = "authenticated") {
  const { rows } = await commeRole(role, () =>
    client.query(`select *, debut::text as debut, fin::text as fin from enregistrer_promotion($1)`, [
      JSON.stringify({ nom: "Offre test", pourcentage: 20, ...donnees }),
    ]),
  );
  return rows[0] as {
    id: string;
    nom: string;
    nom_public: boolean;
    pourcentage: number;
    debut: string;
    fin: string;
  };
}

async function prixDuJour(prix: number, prestationId: string, jour: string) {
  const { rows } = await client.query(`select * from prix_du_jour($1, $2, $3::date)`, [
    prix,
    prestationId,
    jour,
  ]);
  return rows[0] as {
    prix_centimes: number;
    prix_initial_centimes: number | null;
    promotion_id: string | null;
  };
}

describe("prix_du_jour()", () => {
  it("arrondit à l'euro inférieur (45 € à -15 % → 38 €)", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      pourcentage: 15,
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });

    expect(await prixDuJour(4500, soins.simple, "2096-01-15")).toEqual({
      prix_centimes: 3800,
      prix_initial_centimes: 4500,
      promotion_id: promo.id,
    });
  });

  it("donne le même résultat que prixReduitCentimes (TS)", async () => {
    const soins = await creerSoins();
    for (const pourcentage of [1, 7, 15, 33, 50, 90]) {
      const promo = await enregistrer({
        pourcentage,
        debut: "2096-03-01",
        fin: "2096-03-01",
        prestation_ids: [soins.simple],
      });
      for (const prix of [4500, 3999, 12000, 100, 50]) {
        const { prix_centimes } = await prixDuJour(prix, soins.simple, "2096-03-01");
        expect(prix_centimes).toBe(prixReduitCentimes(prix, pourcentage));
      }
      await client.query(`delete from promotions where id = $1`, [promo.id]);
    }
  });

  it("inclut le premier et le dernier jour, pas la veille ni le lendemain", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: "2096-02-10", fin: "2096-02-20", prestation_ids: [soins.simple] });

    expect((await prixDuJour(4500, soins.simple, "2096-02-09")).prix_centimes).toBe(4500);
    expect((await prixDuJour(4500, soins.simple, "2096-02-10")).prix_centimes).toBe(3600);
    expect((await prixDuJour(4500, soins.simple, "2096-02-20")).prix_centimes).toBe(3600);
    expect((await prixDuJour(4500, soins.simple, "2096-02-21")).prix_centimes).toBe(4500);
  });

  it("sans promotion : prix inchangé, ni prix initial ni promotion", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: "2096-02-10", fin: "2096-02-20", prestation_ids: [soins.simple] });

    expect(await prixDuJour(4000, soins.autre, "2096-02-15")).toEqual({
      prix_centimes: 4000,
      prix_initial_centimes: null,
      promotion_id: null,
    });
  });

  it("s'applique au prix de chaque Variante", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: "2096-02-10", fin: "2096-02-20", prestation_ids: [soins.variantes] });

    expect((await prixDuJour(7000, soins.variantes, "2096-02-15")).prix_centimes).toBe(5600);
    expect((await prixDuJour(3000, soins.variantes, "2096-02-15")).prix_centimes).toBe(2400);
  });

  it("prend le jour de Paris par défaut", async () => {
    const soins = await creerSoins();
    const aujourdhui = await jourParis();
    await enregistrer({ debut: aujourdhui, fin: aujourdhui, prestation_ids: [soins.simple] });

    const { rows } = await client.query(`select * from prix_du_jour(4500, $1)`, [soins.simple]);
    expect(rows[0].prix_centimes).toBe(3600);
  });
});

describe("enregistrer_promotion()", () => {
  it("crée une promotion et ses Prestations", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      nom: "  Offre de janvier ",
      nom_public: true,
      pourcentage: 20,
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple, soins.variantes],
    });

    expect(promo).toMatchObject({
      nom: "Offre de janvier",
      nom_public: true,
      pourcentage: 20,
      debut: "2096-01-01",
      fin: "2096-01-31",
    });
    const { rows } = await client.query(
      `select prestation_id from promotions_prestations where promotion_id = $1`,
      [promo.id],
    );
    expect(rows.map((r) => r.prestation_id).sort()).toEqual(
      [soins.simple, soins.variantes].sort(),
    );
  });

  it("le nom n'est pas public par défaut", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });
    expect(promo.nom_public).toBe(false);
  });

  it("modifie une promotion et remplace sa liste de Prestations en entier", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple, soins.variantes],
    });

    const modifiee = await enregistrer({
      id: promo.id,
      nom: "Offre modifiée",
      pourcentage: 30,
      debut: "2096-02-01",
      fin: "2096-02-28",
      prestation_ids: [soins.autre],
    });

    expect(modifiee).toMatchObject({ id: promo.id, nom: "Offre modifiée", pourcentage: 30 });
    const { rows } = await client.query(
      `select prestation_id from promotions_prestations where promotion_id = $1`,
      [promo.id],
    );
    expect(rows.map((r) => r.prestation_id)).toEqual([soins.autre]);
  });

  it("refuse une promotion sans Prestation", async () => {
    await expect(
      enregistrer({ debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [] }),
    ).rejects.toThrow(/promotion_sans_prestation/);
    await expect(enregistrer({ debut: "2096-01-01", fin: "2096-01-31" })).rejects.toThrow(
      /promotion_sans_prestation/,
    );
  });

  it("refuse un pourcentage hors de 1 à 90", async () => {
    const soins = await creerSoins();
    for (const pourcentage of [0, 91, -5]) {
      await expect(
        enregistrer({
          pourcentage,
          debut: "2096-01-01",
          fin: "2096-01-31",
          prestation_ids: [soins.simple],
        }),
      ).rejects.toThrow(/promotion_pourcentage_invalide/);
    }
  });

  it("refuse une fin avant le début, accepte un seul jour", async () => {
    const soins = await creerSoins();
    await expect(
      enregistrer({ debut: "2096-01-31", fin: "2096-01-01", prestation_ids: [soins.simple] }),
    ).rejects.toThrow(/promotion_dates_invalides/);
    await expect(
      enregistrer({ debut: "2096-01-31", prestation_ids: [soins.simple] }),
    ).rejects.toThrow(/promotion_dates_invalides/);
    const promo = await enregistrer({
      debut: "2096-01-31",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });
    expect(promo.fin).toBe("2096-01-31");
  });

  it("refuse un nom vide ou trop long", async () => {
    const soins = await creerSoins();
    for (const nom of ["  ", "x".repeat(81)]) {
      await expect(
        enregistrer({ nom, debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [soins.simple] }),
      ).rejects.toThrow(/promotion_nom_invalide/);
    }
  });

  it("refuse une Prestation inconnue et une promotion inconnue", async () => {
    const soins = await creerSoins();
    await expect(
      enregistrer({
        debut: "2096-01-01",
        fin: "2096-01-31",
        prestation_ids: ["00000000-0000-4000-8000-000000000000"],
      }),
    ).rejects.toThrow(/prestation_introuvable/);
    await expect(
      enregistrer({
        id: "00000000-0000-4000-8000-000000000000",
        debut: "2096-01-01",
        fin: "2096-01-31",
        prestation_ids: [soins.simple],
      }),
    ).rejects.toThrow(/promotion_introuvable/);
  });

  it("n'est pas appelable par le public (anon)", async () => {
    const soins = await creerSoins();
    await expect(
      enregistrer(
        { debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [soins.simple] },
        "anon",
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("pas de chevauchement", () => {
  it("refuse une seconde promotion sur le même soin aux dates qui se croisent, en nommant le soin et la promotion", async () => {
    const soins = await creerSoins();
    await enregistrer({
      nom: "Offre de janvier",
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });

    const erreur = await enregistrer({
      nom: "Fête",
      debut: "2096-01-31",
      fin: "2096-02-10",
      prestation_ids: [soins.autre, soins.simple],
    }).catch((e: { message: string; detail?: string }) => e);

    expect(erreur).toMatchObject({ message: "promotion_chevauchement" });
    expect(JSON.parse((erreur as { detail: string }).detail)).toEqual({
      soin: "Diagnostic promo",
      promotion: "Offre de janvier",
    });
  });

  it("accepte deux promotions consécutives sur le même soin, ou sur deux soins différents", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [soins.simple] });
    await enregistrer({ debut: "2096-02-01", fin: "2096-02-28", prestation_ids: [soins.simple] });
    await enregistrer({ debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [soins.autre] });
  });

  it("refuse une modification de dates qui créerait un chevauchement", async () => {
    const soins = await creerSoins();
    await enregistrer({
      nom: "Janvier",
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });
    const fevrier = await enregistrer({
      nom: "Février",
      debut: "2096-02-01",
      fin: "2096-02-28",
      prestation_ids: [soins.simple],
    });

    await expect(
      enregistrer({
        id: fevrier.id,
        nom: "Février",
        debut: "2096-01-15",
        fin: "2096-02-28",
        prestation_ids: [soins.simple],
      }),
    ).rejects.toThrow(/promotion_chevauchement/);
  });

  it("une promotion modifiée ne se chevauche pas avec elle-même", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });
    await enregistrer({
      id: promo.id,
      debut: "2096-01-10",
      fin: "2096-02-10",
      prestation_ids: [soins.simple],
    });
  });

  it("refuse aussi une écriture directe dans les tables", async () => {
    const soins = await creerSoins();
    await enregistrer({ debut: "2096-01-01", fin: "2096-01-31", prestation_ids: [soins.simple] });
    const { rows } = await client.query(
      `insert into promotions (nom, pourcentage, debut, fin)
       values ('Directe', 10, '2096-01-15', '2096-02-15') returning id`,
    );
    await expect(
      commeRole("authenticated", () =>
        client.query(
          `insert into promotions_prestations (promotion_id, prestation_id) values ($1, $2)`,
          [rows[0].id, soins.simple],
        ),
      ),
    ).rejects.toThrow(/promotion_chevauchement/);
  });
});

describe("terminer_promotion()", () => {
  it("met la date de fin à aujourd'hui (Paris)", async () => {
    const soins = await creerSoins();
    const hier = await jourParis(-1);
    const promo = await enregistrer({
      debut: hier,
      fin: await jourParis(30),
      prestation_ids: [soins.simple],
    });

    const { rows } = await commeRole("authenticated", () =>
      client.query(`select fin::text as fin from terminer_promotion($1)`, [promo.id]),
    );
    expect(rows[0].fin).toBe(await jourParis());
  });

  it("ne prolonge pas une promotion déjà terminée", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      debut: "2020-01-01",
      fin: "2020-01-31",
      prestation_ids: [soins.simple],
    });
    const { rows } = await commeRole("authenticated", () =>
      client.query(`select fin::text as fin from terminer_promotion($1)`, [promo.id]),
    );
    expect(rows[0].fin).toBe("2020-01-31");
  });

  it("refuse une promotion à venir (à supprimer plutôt)", async () => {
    const soins = await creerSoins();
    const promo = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.simple],
    });
    await expect(
      commeRole("authenticated", () =>
        client.query(`select * from terminer_promotion($1)`, [promo.id]),
      ),
    ).rejects.toThrow(/promotion_a_venir/);
  });

  it("refuse une promotion inconnue, et le public", async () => {
    await expect(
      commeRole("authenticated", () =>
        client.query(`select * from terminer_promotion('00000000-0000-4000-8000-000000000000')`),
      ),
    ).rejects.toThrow(/promotion_introuvable/);
    await expect(
      commeRole("anon", () =>
        client.query(`select * from terminer_promotion('00000000-0000-4000-8000-000000000000')`),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

// Une promotion en cours aujourd'hui (Paris) : -20 % sur le soin simple et le
// soin à Variantes.
async function promotionEnCours(soins: Soins, donnees: DonneesPromotion = {}) {
  return enregistrer({
    nom: "Offre en cours",
    debut: await jourParis(-1),
    fin: await jourParis(1),
    prestation_ids: [soins.simple, soins.variantes],
    ...donnees,
  });
}

describe("prix figé à la création", () => {
  it("creer_reservation (site) : prix réduit, prix initial et promotion", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);

    const { rows } = await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [soins.simple, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 3600,
      prix_initial_centimes: 4500,
      promotion_id: promo.id,
    });
  });

  it("creer_reservation (site) : Variante au prix réduit", async () => {
    const soins = await creerSoins();
    await promotionEnCours(soins);

    const { rows } = await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null, $4)`,
        [soins.variantes, PRATICIENNE_ID, JOUR_SOIN, soins.variante70],
      ),
    );
    expect(rows[0]).toMatchObject({ prix_centimes: 5600, prix_initial_centimes: 7000 });
  });

  it("creer_reservation (site) : sans promotion, prix du catalogue", async () => {
    const soins = await creerSoins();
    await promotionEnCours(soins);

    const { rows } = await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [soins.autre, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 4000,
      prix_initial_centimes: null,
      promotion_id: null,
    });
  });

  it("compare la date où l'on réserve, pas la date du soin", async () => {
    const soins = await creerSoins();
    // Promotion future : le soin y tombe, mais on réserve aujourd'hui.
    await enregistrer({ debut: JOUR_SOIN, fin: JOUR_SOIN, prestation_ids: [soins.simple] });

    const { rows } = await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [soins.simple, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    expect(rows[0].prix_centimes).toBe(4500);
  });

  it("creer_reservation_admin : prix réduit", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);

    const { rows } = await commeRole("authenticated", () =>
      client.query(
        `select * from creer_reservation_admin($1, $2, $3, $4, '10:00', 'Léa', null, '06 00 00 00 00')`,
        [soins.variantes, soins.variante30, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 2400,
      prix_initial_centimes: 3000,
      promotion_id: promo.id,
    });
  });

  it("creer_carte_salon : prix réduit", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);

    const { rows } = await commeRole("authenticated", () =>
      client.query(
        `select * from creer_carte_salon($1, null, 'Paul', null, null, 'Léa', 'Paul')`,
        [soins.simple],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 3600,
      prix_initial_centimes: 4500,
      promotion_id: promo.id,
    });
  });

  it("la Réservation déjà créée garde son prix quand la promotion change", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);
    const { rows } = await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [soins.simple, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );

    await promotionEnCours(soins, { id: promo.id, pourcentage: 50 });

    const relue = await client.query(
      `select prix_centimes, prix_initial_centimes, promotion_id from reservations where id = $1`,
      [rows[0].id],
    );
    expect(relue.rows[0]).toEqual({
      prix_centimes: 3600,
      prix_initial_centimes: 4500,
      promotion_id: promo.id,
    });
  });

  it("une Réservation créée depuis une Carte cadeau n'est pas concernée", async () => {
    const soins = await creerSoins();
    const carte = await client.query(
      `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
         acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
       values ($1, 'Diagnostic promo', 60, 4500, 'Paul', 'Léa', 'Paul', date '2098-12-31', 'salon')
       returning id`,
      [soins.simple],
    );
    await promotionEnCours(soins);

    const { rows } = await commeRole("authenticated", () =>
      client.query(
        `select * from creer_reservation_depuis_carte($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [carte.rows[0].id, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 4500,
      prix_initial_centimes: null,
      promotion_id: null,
    });
  });
});

describe("enregistrer_carte_payee() (webhook Stripe)", () => {
  it("fige la promotion et le prix initial transmis tels quels", async () => {
    const soins = await creerSoins();
    // Promotion déjà terminée au moment du webhook : la carte garde ce qui a été payé.
    const promo = await enregistrer({
      debut: "2020-01-01",
      fin: "2020-01-31",
      prestation_ids: [soins.simple],
    });

    const { rows } = await commeRole("service_role", () =>
      client.query(
        `select * from enregistrer_carte_payee(
           p_session_id => 'cs_test_promo', p_prestation_id => $1, p_variante_id => null,
           p_prix_centimes => 3600, p_acheteur_nom => 'Marie', p_acheteur_email => 'marie@test.fr',
           p_acheteur_telephone => null, p_beneficiaire_nom => 'Léa', p_offert_par => 'Marie',
           p_promotion_id => $2, p_prix_initial_centimes => 4500)`,
        [soins.simple, promo.id],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 3600,
      prix_initial_centimes: 4500,
      promotion_id: promo.id,
    });
  });

  it("l'appel sans promotion (9 arguments) marche toujours", async () => {
    const soins = await creerSoins();
    const { rows } = await commeRole("service_role", () =>
      client.query(
        `select * from enregistrer_carte_payee('cs_test_sans_promo', $1, null, 4500, 'Marie',
           'marie@test.fr', null, 'Léa', 'Marie')`,
        [soins.simple],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 4500,
      prix_initial_centimes: null,
      promotion_id: null,
    });
  });

  it("une promotion supprimée avant le webhook ne bloque pas la carte", async () => {
    const soins = await creerSoins();
    const { rows } = await commeRole("service_role", () =>
      client.query(
        `select * from enregistrer_carte_payee('cs_test_promo_supprimee', $1, null, 3600, 'Marie',
           'marie@test.fr', null, 'Léa', 'Marie', '00000000-0000-4000-8000-000000000000', 4500)`,
        [soins.simple],
      ),
    );
    expect(rows[0]).toMatchObject({
      prix_centimes: 3600,
      prix_initial_centimes: 4500,
      promotion_id: null,
    });
  });

  it("la vue cartes_cadeaux_etat expose le prix initial et la promotion", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);
    const carte = await commeRole("authenticated", () =>
      client.query(
        `select id from creer_carte_salon($1, null, 'Paul', null, null, 'Léa', 'Paul')`,
        [soins.simple],
      ),
    );
    const { rows } = await commeRole("authenticated", () =>
      client.query(
        `select prix_initial_centimes, promotion_id from cartes_cadeaux_etat where id = $1`,
        [carte.rows[0].id],
      ),
    );
    expect(rows[0]).toEqual({ prix_initial_centimes: 4500, promotion_id: promo.id });
  });
});

describe("suppression", () => {
  it("supprime une promotion jamais utilisée (et ses liaisons)", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);
    await commeRole("authenticated", () =>
      client.query(`delete from promotions where id = $1`, [promo.id]),
    );
    const { rows } = await client.query(
      `select count(*)::int as n from promotions_prestations where promotion_id = $1`,
      [promo.id],
    );
    expect(rows[0].n).toBe(0);
  });

  it("refuse si une Réservation l'a utilisée", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);
    await commeRole("anon", () =>
      client.query(
        `select * from creer_reservation($1, $2, $3, '10:00', 'Léa', 'lea@test.fr', null)`,
        [soins.simple, PRATICIENNE_ID, JOUR_SOIN],
      ),
    );
    await expect(
      commeRole("authenticated", () =>
        client.query(`delete from promotions where id = $1`, [promo.id]),
      ),
    ).rejects.toThrow(/promotion_utilisee/);
  });

  it("refuse si une Carte cadeau l'a utilisée", async () => {
    const soins = await creerSoins();
    const promo = await promotionEnCours(soins);
    await commeRole("authenticated", () =>
      client.query(`select * from creer_carte_salon($1, null, 'Paul', null, null, 'Léa', 'Paul')`, [
        soins.simple,
      ]),
    );
    await expect(
      commeRole("authenticated", () =>
        client.query(`delete from promotions where id = $1`, [promo.id]),
      ),
    ).rejects.toThrow(/promotion_utilisee/);
  });
});

describe("lecture publique", () => {
  it("promotions_en_cours() donne pour chaque Prestation active la promotion du jour", async () => {
    const soins = await creerSoins();
    const fin = await jourParis(1);
    const promo = await promotionEnCours(soins, { nom: "Offre secrète", nom_public: false });
    await enregistrer({
      nom: "Offre future",
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.autre],
    });

    const { rows } = await commeRole("anon", () =>
      client.query(
        `select prestation_id, promotion_id, pourcentage, fin::text as fin, nom
         from promotions_en_cours() where prestation_id = any($1) order by prestation_id`,
        [[soins.simple, soins.autre, soins.variantes]],
      ),
    );
    expect(rows).toEqual(
      [soins.simple, soins.variantes].sort().map((prestation_id) => ({
        prestation_id,
        promotion_id: promo.id,
        pourcentage: 20,
        fin,
        nom: null,
      })),
    );
  });

  it("donne le nom quand il est public, et ignore les Prestations inactives", async () => {
    const soins = await creerSoins();
    await promotionEnCours(soins, { nom: "Offre de janvier", nom_public: true });
    await client.query(`update prestations set actif = false where id = $1`, [soins.variantes]);

    const { rows } = await commeRole("anon", () =>
      client.query(`select prestation_id, nom from promotions_en_cours() where prestation_id = any($1)`, [
        [soins.simple, soins.variantes],
      ]),
    );
    expect(rows).toEqual([{ prestation_id: soins.simple, nom: "Offre de janvier" }]);
  });

  it("anon ne lit que les promotions en cours, jamais leur nom interne", async () => {
    const soins = await creerSoins();
    const enCours = await promotionEnCours(soins);
    const future = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.autre],
    });

    const { rows } = await commeRole("anon", () =>
      client.query(`select id from promotions where id = any($1)`, [[enCours.id, future.id]]),
    );
    expect(rows).toEqual([{ id: enCours.id }]);

    const liaisons = await commeRole("anon", () =>
      client.query(`select promotion_id from promotions_prestations where promotion_id = any($1)`, [
        [enCours.id, future.id],
      ]),
    );
    expect(liaisons.rows.every((r) => r.promotion_id === enCours.id)).toBe(true);
    expect(liaisons.rows).toHaveLength(2);

    await expect(
      commeRole("anon", () => client.query(`select nom from promotions`)),
    ).rejects.toThrow(/permission denied/);
    await expect(
      commeRole("anon", () => client.query(`delete from promotions where id = $1`, [enCours.id])),
    ).rejects.toThrow(/permission denied/);
  });

  it("la praticienne lit toutes les promotions", async () => {
    const soins = await creerSoins();
    const future = await enregistrer({
      debut: "2096-01-01",
      fin: "2096-01-31",
      prestation_ids: [soins.autre],
    });
    const { rows } = await commeRole("authenticated", () =>
      client.query(`select nom from promotions where id = $1`, [future.id]),
    );
    expect(rows).toHaveLength(1);
  });
});
