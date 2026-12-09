// @vitest-environment node
// Actions admin des Promotions (ADR-0013) et lecture de la page admin,
// exécutées pour de vrai : session de la praticienne du seed (supabase-js
// connecté), base de test locale (`npm run db:test:start`), jamais de mock de
// la base (ADR-0007). Seul le cache Next (hors requête) est simulé.
// Base partagée : chaque test crée ses propres soins et promotions, supprimés
// à la fin.
import { readFileSync } from "node:fs";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// URL et clé anon de la stack locale : stables, documentées dans
// .env.local.example (Next ne charge pas .env.local quand NODE_ENV=test).
function variableLocale(nom: string): string {
  if (process.env[nom]) return process.env[nom];
  const exemple = readFileSync(new URL("../../../.env.local.example", import.meta.url), "utf8");
  const valeur = exemple.match(new RegExp(`^${nom}=(.+)$`, "m"))?.[1]?.trim();
  if (!valeur) throw new Error(`${nom} introuvable`);
  return valeur;
}
const SUPABASE_URL = variableLocale("NEXT_PUBLIC_SUPABASE_URL");
const SUPABASE_ANON_KEY = variableLocale("NEXT_PUBLIC_SUPABASE_ANON_KEY");
// Lues par createPublicClient() (catalogue de la page admin).
process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));

const { revalidatePath } = await import("next/cache");
const { enregistrerPromotion, supprimerPromotion, terminerPromotion } = await import(
  "./promotions-admin"
);
const { default: PromotionsPage } = await import("@/app/admin/(app)/promotions/page");

let pg: Client;
let categorieId: string;
let soinA: string;
let soinB: string;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION_STRING });
  await pg.connect();

  session = creerClientSupabase(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const { error } = await session.auth.signInWithPassword({
    email: "praticienne@stigey.fr",
    password: "stigey-dev-2026",
  });
  if (error) throw error;

  const cat = await pg.query(
    `insert into categories_prestations (nom) values ('Test admin promotions') returning id`,
  );
  categorieId = cat.rows[0].id;
  const a = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Soin A promo admin', 60, 4500, $1) returning id`,
    [categorieId],
  );
  const b = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Soin B promo admin', 30, 3000, $1) returning id`,
    [categorieId],
  );
  soinA = a.rows[0].id;
  soinB = b.rows[0].id;
});

// Promotions de ce fichier : celles qui portent sur ses soins.
async function promotionsDuFichier(): Promise<string[]> {
  const { rows } = await pg.query(
    `select distinct promotion_id from promotions_prestations where prestation_id = any($1)`,
    [[soinA, soinB]],
  );
  return rows.map((r) => r.promotion_id as string);
}

afterEach(async () => {
  const ids = await promotionsDuFichier();
  await pg.query(`delete from cartes_cadeaux where promotion_id = any($1)`, [ids]);
  await pg.query(`delete from promotions where id = any($1)`, [ids]);
  vi.mocked(revalidatePath).mockClear();
});

afterAll(async () => {
  await pg.query(`delete from prestations where categorie_id = $1`, [categorieId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

async function jourParis(decalage = 0): Promise<string> {
  const { rows } = await pg.query(
    `select ((now() at time zone 'Europe/Paris')::date + $1::int)::text as jour`,
    [decalage],
  );
  return rows[0].jour as string;
}

async function lirePromotion(nom: string) {
  const { rows } = await pg.query(
    `select p.id, p.nom, p.nom_public, p.pourcentage, p.debut::text, p.fin::text,
            array(select prestation_id from promotions_prestations l
                  where l.promotion_id = p.id order by prestation_id) as soins
     from promotions p
     where p.nom = $1 and exists (
       select 1 from promotions_prestations l
       where l.promotion_id = p.id and l.prestation_id = any($2))`,
    [nom, [soinA, soinB]],
  );
  return rows[0] as
    | { id: string; nom_public: boolean; pourcentage: number; debut: string; fin: string; soins: string[] }
    | undefined;
}

function donnees(surcharges: Record<string, unknown> = {}) {
  return {
    nom: "Offre test admin",
    nomPublic: false,
    pourcentage: 20,
    debut: "2097-01-01",
    fin: "2097-01-31",
    prestationIds: [soinA],
    ...surcharges,
  };
}

describe("enregistrerPromotion", () => {
  it("crée puis modifie une promotion, la liste de soins remplacée en entier", async () => {
    expect(await enregistrerPromotion(donnees())).toEqual({});
    const creee = await lirePromotion("Offre test admin");
    expect(creee).toMatchObject({ nom_public: false, pourcentage: 20, debut: "2097-01-01" });
    expect(creee!.soins).toEqual([soinA]);
    expect(revalidatePath).toHaveBeenCalledWith("/prestations");

    const resultat = await enregistrerPromotion(
      donnees({ id: creee!.id, nomPublic: true, pourcentage: 15, prestationIds: [soinB] }),
    );
    expect(resultat).toEqual({});
    const modifiee = await lirePromotion("Offre test admin");
    expect(modifiee).toMatchObject({ id: creee!.id, nom_public: true, pourcentage: 15 });
    expect(modifiee!.soins).toEqual([soinB]);
  });

  it("refuse un chevauchement avec un message qui nomme le soin et la promotion", async () => {
    await enregistrerPromotion(donnees({ nom: "Offre de janvier test" }));
    const resultat = await enregistrerPromotion(
      donnees({ nom: "Offre doublon test", debut: "2097-01-20", fin: "2097-02-10" }),
    );
    expect(resultat.error).toBe(
      "Le soin « Soin A promo admin » est déjà dans la promotion « Offre de janvier test » à ces dates.",
    );
  });

  it("traduit les règles métier de la base", async () => {
    expect((await enregistrerPromotion(donnees({ prestationIds: [] }))).error).toBe(
      "Choisissez au moins un soin.",
    );
    expect((await enregistrerPromotion(donnees({ pourcentage: 95 }))).error).toBe(
      "La réduction doit être comprise entre 1 et 90 %.",
    );
    expect((await enregistrerPromotion(donnees({ debut: "2097-02-01" }))).error).toBe(
      "Indiquez une date de début et une date de fin, la fin après le début.",
    );
  });

  it("rejette une entrée mal formée sans appeler la base", async () => {
    expect((await enregistrerPromotion({ nom: "x" })).error).toBe("Promotion invalide.");
    expect((await enregistrerPromotion(donnees({ prestationIds: ["pas-un-uuid"] }))).error).toBe(
      "Promotion invalide.",
    );
    expect((await enregistrerPromotion(donnees({ fin: "" }))).error).toBe(
      "Indiquez une date de début et une date de fin, la fin après le début.",
    );
  });
});

describe("terminerPromotion", () => {
  it("met la fin à aujourd'hui pour une promotion en cours", async () => {
    await enregistrerPromotion(
      donnees({ nom: "En cours test", debut: await jourParis(-3), fin: await jourParis(10) }),
    );
    const promo = await lirePromotion("En cours test");
    expect(await terminerPromotion(promo!.id)).toEqual({});
    expect((await lirePromotion("En cours test"))!.fin).toBe(await jourParis(0));
  });

  it("refuse une promotion à venir et propose de la supprimer", async () => {
    await enregistrerPromotion(donnees({ nom: "À venir test" }));
    const promo = await lirePromotion("À venir test");
    expect((await terminerPromotion(promo!.id)).error).toBe(
      "Cette promotion n'a pas encore commencé : supprimez-la plutôt.",
    );
  });
});

describe("supprimerPromotion", () => {
  it("supprime une promotion jamais utilisée", async () => {
    await enregistrerPromotion(donnees({ nom: "À supprimer test" }));
    const promo = await lirePromotion("À supprimer test");
    expect(await supprimerPromotion(promo!.id)).toEqual({});
    expect(await lirePromotion("À supprimer test")).toBeUndefined();
  });

  it("refuse de supprimer une promotion liée à une carte cadeau", async () => {
    await enregistrerPromotion(donnees({ nom: "Utilisée test" }));
    const promo = await lirePromotion("Utilisée test");
    await pg.query(
      `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
         prix_initial_centimes, promotion_id, acheteur_nom, beneficiaire_nom, offert_par,
         valable_jusqu_au, origine)
       values ($1, 'Soin A promo admin', 60, 3600, 4500, $2, 'Paul', 'Léa', 'Paul',
         current_date + 30, 'salon')`,
      [soinA, promo!.id],
    );
    expect((await supprimerPromotion(promo!.id)).error).toContain("ne peut plus être supprimée");
    expect(await lirePromotion("Utilisée test")).toBeDefined();
  });

  it("signale une promotion déjà disparue", async () => {
    expect((await supprimerPromotion("00000000-0000-4000-8000-000000000000")).error).toBe(
      "Les données ont changé entre-temps : rechargez la page puis réessayez.",
    );
  });
});

describe("page admin des promotions", () => {
  it("liste statut, période, soins et usages ; propose les soins actifs par catégorie", async () => {
    await enregistrerPromotion(
      donnees({ nom: "Page test", debut: await jourParis(-1), fin: await jourParis(5), prestationIds: [soinA, soinB] }),
    );
    const promo = await lirePromotion("Page test");
    await pg.query(
      `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
         prix_initial_centimes, promotion_id, acheteur_nom, beneficiaire_nom, offert_par,
         valable_jusqu_au, origine)
       values ($1, 'Soin A promo admin', 60, 3600, 4500, $2, 'Paul', 'Léa', 'Paul',
         current_date + 30, 'salon')`,
      [soinA, promo!.id],
    );

    const page = await PromotionsPage();
    const { promotions, groupes, aujourdhui } = page.props;
    expect(aujourdhui).toBe(await jourParis(0));

    const item = promotions.find((p: { id: string }) => p.id === promo!.id);
    expect(item).toMatchObject({
      nom: "Page test",
      pourcentage: 20,
      statut: "en_cours",
      nbReservations: 0,
      nbCartes: 1,
    });
    expect([...item.soins].sort()).toEqual(["Soin A promo admin", "Soin B promo admin"]);
    expect(item.periode).toMatch(/^Du \d+ \S+ \d{4} au \d+ \S+ \d{4}$/);

    const groupe = groupes.find((g: { id: string }) => g.id === categorieId);
    expect(groupe.soins.map((s: { nom: string }) => s.nom)).toEqual([
      "Soin A promo admin",
      "Soin B promo admin",
    ]);
  });
});
