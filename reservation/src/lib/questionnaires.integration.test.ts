// Questionnaire par Prestation (CONTEXT.md : Questionnaire, ADR-0014) : règles
// portées par la base — enregistrement avec la Prestation, questions
// obligatoires imposées sur le site seulement, contrôle des réponses, réponses
// figées sur la Réservation. Test d'intégration contre le vrai Postgres de
// test local (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const JOUR = jourDeTest(49); // date hors seed, dédiée à ce test

let client: Client;

beforeAll(async () => {
  client = new Client({ connectionString: CONNECTION_STRING });
  await client.connect();
});

afterAll(async () => {
  await client.end();
});

// Chaque test tourne dans sa propre transaction, annulée à la fin.
beforeEach(async () => {
  await client.query("BEGIN");
});

afterEach(async () => {
  await client.query("ROLLBACK");
});

// Un échec attendu abandonne la transaction du test ; le SAVEPOINT permet de
// continuer à requêter après.
async function echoue<T>(action: () => Promise<T>): Promise<T> {
  await client.query("savepoint refus");
  try {
    return await action();
  } catch (erreur) {
    await client.query("rollback to savepoint refus");
    throw erreur;
  }
}

async function commeRole<T>(role: "anon" | "authenticated", action: () => Promise<T>): Promise<T> {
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

type QuestionEntree = {
  id?: string;
  libelle: string;
  type: "texte" | "choix_unique" | "choix_multiple" | "oui_non";
  choix?: string[];
  obligatoire: boolean;
};

const LONGUEUR: QuestionEntree = {
  libelle: "Longueur de vos cheveux",
  type: "choix_unique",
  choix: ["Courts", "Mi-longs", "Longs"],
  obligatoire: true,
};
const PREMIERE: QuestionEntree = { libelle: "Première visite ?", type: "oui_non", obligatoire: false };
const CONNU: QuestionEntree = {
  libelle: "Comment nous avez-vous connus ?",
  type: "choix_multiple",
  choix: ["Instagram", "Bouche-à-oreille", "Google"],
  obligatoire: false,
};
const PRENOM_USAGE: QuestionEntree = { libelle: "Prénom d'usage", type: "texte", obligatoire: false };

async function enregistrer(questions: QuestionEntree[] | null, id: string | null = null) {
  const categorie = id
    ? null
    : (await client.query(`insert into categories_prestations (nom) values ('Soins') returning id`))
        .rows[0].id;
  const { rows } = await client.query(
    `select enregistrer_prestation($1, $2::jsonb, '[]'::jsonb, $3::jsonb) as id`,
    [
      id,
      JSON.stringify({
        nom: "Head spa",
        categorie_id:
          categorie ??
          (await client.query(`select categorie_id from prestations where id = $1`, [id])).rows[0]
            .categorie_id,
        duree_minutes: 60,
        prix_centimes: 5000,
        accroche: "",
        description: "",
        cible: "",
        mise_en_avant: false,
        image_url: "",
      }),
      questions === null ? null : JSON.stringify(questions),
    ],
  );
  return rows[0].id as string;
}

async function questions(prestationId: string) {
  const { rows } = await client.query(
    `select id, libelle, type, choix, obligatoire, ordre
     from questions_prestations where prestation_id = $1 and actif order by ordre`,
    [prestationId],
  );
  return rows as (QuestionEntree & { id: string; ordre: number })[];
}

async function reserver(prestationId: string, reponses: object, heure = "09:00") {
  const { rows } = await client.query(
    `select * from creer_reservation($1, $2, $3, $4, 'Alice', 'alice@test.fr', null, null, $5::jsonb)`,
    [prestationId, PRATICIENNE_ID, JOUR, heure, JSON.stringify(reponses)],
  );
  return rows[0];
}

describe("enregistrer_prestation() avec questions", () => {
  it("crée les questions dans l'ordre donné", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE]);
    const qs = await questions(id);
    expect(qs.map((q) => [q.libelle, q.type, q.choix, q.obligatoire, q.ordre])).toEqual([
      ["Longueur de vos cheveux", "choix_unique", ["Courts", "Mi-longs", "Longs"], true, 1],
      ["Première visite ?", "oui_non", [], false, 2],
    ]);
  });

  it("met à jour, réordonne et désactive les questions retirées", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE]);
    const [longueur] = await questions(id);
    await enregistrer([CONNU, { ...LONGUEUR, id: longueur.id, obligatoire: false }], id);

    const qs = await questions(id);
    expect(qs.map((q) => [q.libelle, q.obligatoire])).toEqual([
      ["Comment nous avez-vous connus ?", false],
      ["Longueur de vos cheveux", false],
    ]);
    expect(qs[1].id).toBe(longueur.id);
  });

  it("laisse les questions intactes quand la liste n'est pas envoyée", async () => {
    const id = await enregistrer([LONGUEUR]);
    await enregistrer(null, id);
    expect(await questions(id)).toHaveLength(1);
  });

  it("refuse une question à choix sans au moins deux réponses possibles", async () => {
    await expect(
      echoue(() => enregistrer([{ ...LONGUEUR, choix: ["Courts"] }])),
    ).rejects.toThrow();
  });
});

describe("creer_reservation() avec réponses (site)", () => {
  it("fige les réponses dans l'ordre des questions, sans les facultatives vides", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE, CONNU, PRENOM_USAGE]);
    const [longueur, premiere, connu, prenom] = await questions(id);

    const r = await reserver(id, {
      [connu.id]: ["Google", "Instagram"],
      [longueur.id]: "Longs",
      [premiere.id]: false,
      [prenom.id]: "   ",
    });

    expect(r.reponses).toEqual([
      { question: "Longueur de vos cheveux", type: "choix_unique", valeur: "Longs" },
      { question: "Première visite ?", type: "oui_non", valeur: false },
      { question: "Comment nous avez-vous connus ?", type: "choix_multiple", valeur: ["Google", "Instagram"] },
    ]);
  });

  it("garde les réponses figées quand la question change ensuite", async () => {
    const id = await enregistrer([LONGUEUR]);
    const [longueur] = await questions(id);
    const r = await reserver(id, { [longueur.id]: "Courts" });

    await enregistrer([], id);

    const { rows } = await client.query(`select reponses from reservations where id = $1`, [r.id]);
    expect(rows[0].reponses).toEqual([
      { question: "Longueur de vos cheveux", type: "choix_unique", valeur: "Courts" },
    ]);
  });

  it("impose les questions obligatoires", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE]);
    const [, premiere] = await questions(id);
    await expect(echoue(() => reserver(id, { [premiere.id]: true }))).rejects.toThrow(
      "reponse_obligatoire_manquante",
    );
  });

  it("refuse une réponse hors des choix, du mauvais type ou trop longue", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE, CONNU, PRENOM_USAGE]);
    const [longueur, premiere, connu, prenom] = await questions(id);
    const base = { [longueur.id]: "Longs" };

    for (const reponses of [
      { [longueur.id]: "Rasés" },
      { ...base, [premiere.id]: "oui" },
      { ...base, [connu.id]: "Google" },
      { ...base, [connu.id]: ["Google", "Google"] },
      { ...base, [connu.id]: ["TikTok"] },
      { ...base, [prenom.id]: "x".repeat(201) },
    ]) {
      await expect(echoue(() => reserver(id, reponses))).rejects.toThrow("reponses_invalides");
    }
  });

  it("refuse une réponse à une question d'une autre prestation ou retirée", async () => {
    const autre = await enregistrer([PREMIERE]);
    const [premiereAutre] = await questions(autre);
    const id = await enregistrer([LONGUEUR]);
    const [longueur] = await questions(id);

    await expect(
      echoue(() => reserver(id, { [longueur.id]: "Longs", [premiereAutre.id]: true })),
    ).rejects.toThrow("reponses_invalides");
  });

  it("reste possible sans questionnaire, sans réponses", async () => {
    const id = await enregistrer([]);
    const r = await reserver(id, {});
    expect(r.reponses).toEqual([]);
  });
});

describe("creer_reservation_admin() avec réponses (salon)", () => {
  it("n'impose pas les questions obligatoires mais fige celles données", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE]);
    const [, premiere] = await questions(id);

    const { rows } = await client.query(
      `select * from creer_reservation_admin($1, null, $2, $3, '10:00', 'Léa', null, '06 00 00 00 00', $4::jsonb)`,
      [id, PRATICIENNE_ID, JOUR, JSON.stringify({ [premiere.id]: true })],
    );
    expect(rows[0].reponses).toEqual([
      { question: "Première visite ?", type: "oui_non", valeur: true },
    ]);
  });
});

describe("visibilité", () => {
  it("le public lit les questions actives, pas celles retirées", async () => {
    const id = await enregistrer([LONGUEUR, PREMIERE]);
    await enregistrer([PREMIERE], id);

    const { rows } = await commeRole("anon", () =>
      client.query(`select libelle from questions_prestations where prestation_id = $1`, [id]),
    );
    expect(rows.map((r) => r.libelle)).toEqual(["Première visite ?"]);
  });

  it("le public ne peut pas appeler figer_reponses directement", async () => {
    const id = await enregistrer([LONGUEUR]);
    await expect(
      commeRole("anon", () => client.query(`select figer_reponses($1, '{}'::jsonb, false)`, [id])),
    ).rejects.toThrow();
  });
});
