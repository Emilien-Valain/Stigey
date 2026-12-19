// @vitest-environment node
// Code promo (ADR-0016) côté serveur : vérification depuis le tunnel et
// l'admin, création d'une Réservation avec le code, refus traduit en message.
// Actions exécutées pour de vrai contre la base locale
// (`npm run db:test:start`), jamais de mock de la base (ADR-0007). Seuls sont
// simulés le cache Next et l'envoi d'email. Base partagée : le test crée ses
// données et les supprime.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

function variableLocale(nom: string): string {
  if (process.env[nom]) return process.env[nom];
  const exemple = readFileSync(new URL("../../../.env.local.example", import.meta.url), "utf8");
  const valeur = exemple.match(new RegExp(`^${nom}=(.+)$`, "m"))?.[1]?.trim();
  if (!valeur) throw new Error(`${nom} introuvable`);
  return valeur;
}
process.env.NEXT_PUBLIC_SUPABASE_URL = variableLocale("NEXT_PUBLIC_SUPABASE_URL");
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = variableLocale("NEXT_PUBLIC_SUPABASE_ANON_KEY");

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const JOUR = jourDeTest(77);
// Unique par exécution : le code est unique en base, même expiré.
const CODE = `T${randomUUID().slice(0, 8).toUpperCase()}`;
const CODE_EXPIRE = `X${randomUUID().slice(0, 8).toUpperCase()}`;

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerConfirmation: vi.fn(async () => {}),
  envoyerNotificationPraticienne: vi.fn(async () => {}),
}));

const { verifierCodePromo, verifierCodePromoAdmin } = await import("./codes-promo");
const { creerReservation } = await import("./reservations-publiques");
const { creerReservationAdmin } = await import("./reservations-admin");
const { vendreCarteAuSalon } = await import("./cartes-cadeaux-admin");

let pg: Client;
let categorieId: string;
let soin: string; // 40 €
let autreSoin: string;
const promotions: string[] = [];

async function promotion(code: string, debut: number, fin: number, prestationId: string, plafond: number | null) {
  const { rows } = await pg.query(
    `insert into promotions (nom, pourcentage, debut, fin, code, plafond)
     select 'Code test', 25, jour + $1::int, jour + $2::int, $3, $4
     from (select (now() at time zone 'Europe/Paris')::date as jour) j returning id`,
    [debut, fin, code, plafond],
  );
  await pg.query(`insert into promotions_prestations (promotion_id, prestation_id) values ($1, $2)`, [
    rows[0].id,
    prestationId,
  ]);
  promotions.push(rows[0].id);
}

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION_STRING });
  await pg.connect();

  session = creerClientSupabase(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );
  const { error } = await session.auth.signInWithPassword({
    email: "praticienne@stigey.fr",
    password: "stigey-dev-2026",
  });
  if (error) throw error;

  const cat = await pg.query(
    `insert into categories_prestations (nom) values ('Test codes promo actions') returning id`,
  );
  categorieId = cat.rows[0].id;
  const s = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Diagnostic code action', 60, 4000, $1), ('Massage code action', 30, 3000, $1) returning id`,
    [categorieId],
  );
  soin = s.rows[0].id;
  autreSoin = s.rows[1].id;
  await promotion(CODE, -1, 1, soin, 1);
  await promotion(CODE_EXPIRE, -5, -2, soin, null);
});

afterAll(async () => {
  await pg.query(`delete from reservations where prestation_id = any($1)`, [[soin, autreSoin]]);
  await pg.query(`delete from cartes_cadeaux where prestation_id = any($1)`, [[soin, autreSoin]]);
  await pg.query(`delete from promotions where id = any($1)`, [promotions]);
  await pg.query(`delete from prestations where id = any($1)`, [[soin, autreSoin]]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

describe("verifierCodePromo (site)", () => {
  it("accepte le code, casse ignorée, au prix lu en base", async () => {
    expect(await verifierCodePromo({ prestationId: soin, code: CODE.toLowerCase() })).toEqual({
      ok: true,
      code: CODE,
      pourcentage: 25,
      prixCentimes: 3000,
      prixInitialCentimes: 4000,
    });
  });

  it("nomme le soin quand le code ne s'y applique pas", async () => {
    expect(await verifierCodePromo({ prestationId: autreSoin, code: CODE })).toMatchObject({
      ok: false,
      message: "Ce code ne s'applique pas au soin « Massage code action ».",
    });
  });

  it("refuse un code expiré, inconnu ou mal formé", async () => {
    expect(await verifierCodePromo({ prestationId: soin, code: CODE_EXPIRE })).toMatchObject({
      ok: false,
      message: "Ce code a expiré.",
    });
    expect(await verifierCodePromo({ prestationId: soin, code: "NEXISTEPAS" })).toMatchObject({
      refus: "code_inconnu",
    });
    expect(await verifierCodePromo({ prestationId: soin, code: "a b" })).toMatchObject({
      refus: "code_inconnu",
    });
  });

  it("le site ne peut pas forcer, l'admin si", async () => {
    expect(await verifierCodePromoAdmin({ prestationId: soin, code: CODE_EXPIRE }, false)).toMatchObject({
      ok: false,
      refus: "code_expire",
    });
    expect(await verifierCodePromoAdmin({ prestationId: soin, code: CODE_EXPIRE }, true)).toMatchObject({
      ok: true,
      prixCentimes: 3000,
    });
  });
});

describe("creerReservation avec un code", () => {
  const resa = (heure: string, email: string, code?: string) =>
    creerReservation({
      prestationId: soin,
      jour: JOUR,
      heure,
      nom: "Léa",
      email,
      telephone: "",
      code,
    });

  it("fige le prix réduit, puis refuse le code épuisé avec un message", async () => {
    expect(await resa("10:00", "lea@test.fr", CODE)).toMatchObject({ ok: true });
    const { rows } = await pg.query(
      `select prix_centimes, prix_initial_centimes from reservations where prestation_id = $1 and jour = $2`,
      [soin, JOUR],
    );
    expect(rows[0]).toEqual({ prix_centimes: 3000, prix_initial_centimes: 4000 });

    expect(await resa("14:00", "paul@test.fr", CODE)).toEqual({
      ok: false,
      conflit: false,
      erreur: "Ce code a déjà été utilisé le nombre de fois prévu.",
      codeRefuse: true,
    });
  });
});

describe("admin : code promo et « Appliquer quand même »", () => {
  const saisie = (heure: string, forcerCode: boolean) => ({
    prestationId: soin,
    varianteId: null,
    jour: JOUR,
    heure,
    nom: "Paul",
    email: "",
    telephone: "0700000000",
    code: CODE_EXPIRE,
    forcerCode,
  });

  it("creerReservationAdmin : refuse un code expiré, l'accepte forcé", async () => {
    expect(await creerReservationAdmin(saisie("16:00", false))).toEqual({ error: "Ce code a expiré." });
    expect(await creerReservationAdmin(saisie("16:00", true))).toEqual({});
    const { rows } = await pg.query(
      `select prix_centimes from reservations where prestation_id = $1 and jour = $2 and heure_debut = '16:00'`,
      [soin, JOUR],
    );
    expect(rows[0].prix_centimes).toBe(3000);
  });

  it("vendreCarteAuSalon : carte au prix du code", async () => {
    const resultat = await vendreCarteAuSalon({
      prestationId: soin,
      varianteId: null,
      acheteurNom: "Paul",
      acheteurEmail: "",
      acheteurTelephone: "",
      beneficiaireNom: "Léa",
      offertPar: "Paul",
      code: CODE_EXPIRE,
      forcerCode: true,
    });
    expect(resultat.carteId).toBeTruthy();
    const { rows } = await pg.query(`select prix_centimes from cartes_cadeaux where id = $1`, [resultat.carteId]);
    expect(rows[0].prix_centimes).toBe(3000);
  });
});
