// @vitest-environment node
// Nouvelle réservation saisie par la praticienne (ADR-0012, plan T4) : actions
// exécutées pour de vrai avec la session de la praticienne du seed, contre la
// base locale (`npm run db:test:start`), jamais de mock de la base (ADR-0007).
// Seuls sont simulés le cache Next (hors requête) et l'envoi d'email.
// Base partagée : dates de juin 2096 réservées à ce fichier, données supprimées à la fin.
import { readFileSync } from "node:fs";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

function variableLocale(nom: string): string {
  if (process.env[nom]) return process.env[nom];
  const exemple = readFileSync(new URL("../../../.env.local.example", import.meta.url), "utf8");
  const valeur = exemple.match(new RegExp(`^${nom}=(.+)$`, "m"))?.[1]?.trim();
  if (!valeur) throw new Error(`${nom} introuvable`);
  return valeur;
}
const SUPABASE_URL = variableLocale("NEXT_PUBLIC_SUPABASE_URL");
const SUPABASE_ANON_KEY = variableLocale("NEXT_PUBLIC_SUPABASE_ANON_KEY");

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const LUNDI = "2096-06-04"; // fermé (seed)
const MARDI = "2096-06-05"; // 10 h – 19 h (seed)

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerConfirmation: vi.fn(async () => {}),
  envoyerNotificationPraticienne: vi.fn(async () => {}),
}));

const { envoyerConfirmation, envoyerNotificationPraticienne } = await import(
  "@/lib/notify/reservation-emails"
);
const { creerReservationAdmin, listerCreneauxPourNouvelleReservation } = await import(
  "./reservations-admin"
);

let pg: Client;
let categorieId: string;
let prestationId: string; // 60 min / 50 €
let coiffageId: string;
let tressesId: string; // 90 min / 70 €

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
    `insert into categories_prestations (nom) values ('Test nouvelle réservation') returning id`,
  );
  categorieId = cat.rows[0].id;
  const presta = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Diagnostic nouvelle resa', 60, 5000, $1) returning id`,
    [categorieId],
  );
  prestationId = presta.rows[0].id;
  const coiffage = await pg.query(
    `insert into prestations (nom, categorie_id) values ('Coiffage nouvelle resa', $1) returning id`,
    [categorieId],
  );
  coiffageId = coiffage.rows[0].id;
  const v = await pg.query(
    `insert into variantes_prestations (prestation_id, nom, duree_minutes, prix_centimes)
     values ($1, 'Tresses', 90, 7000), ($1, 'Chignon', 60, 4000) returning id`,
    [coiffageId],
  );
  tressesId = v.rows[0].id;
});

afterAll(async () => {
  await pg.query(`delete from reservations where prestation_id = any($1)`, [[prestationId, coiffageId]]);
  await pg.query(`delete from variantes_prestations where prestation_id = $1`, [coiffageId]);
  await pg.query(`delete from prestations where id = any($1)`, [[prestationId, coiffageId]]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

beforeEach(() => {
  vi.mocked(envoyerConfirmation).mockClear();
  vi.mocked(envoyerNotificationPraticienne).mockClear();
});

afterEach(async () => {
  await pg.query(`delete from reservations where jour between '2096-06-01' and '2096-06-30'`);
});

const client = { nom: "Mariam Coulibaly", email: "mariam@test.fr", telephone: "06 33 81 29 54" };

describe("listerCreneauxPourNouvelleReservation", () => {
  it("donne les heures libres avec la durée du catalogue (Variante comprise)", async () => {
    await pg.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin)
       values ($1, $2, 'Autre', 'autre@test.fr', $3, '12:00', '13:00')`,
      [PRATICIENNE_ID, prestationId, MARDI],
    );
    const simple = await listerCreneauxPourNouvelleReservation(prestationId, null, MARDI);
    expect(simple.heures).toContain("10:00");
    expect(simple.heures).toContain("11:00");
    expect(simple.heures).not.toContain("12:00");

    // 90 min : 11:00 déborderait sur la Réservation de 12:00.
    const tresses = await listerCreneauxPourNouvelleReservation(coiffageId, tressesId, MARDI);
    expect(tresses.heures).toContain("10:00");
    expect(tresses.heures).not.toContain("11:00");
  });

  it("ne propose rien un jour fermé", async () => {
    expect((await listerCreneauxPourNouvelleReservation(prestationId, null, LUNDI)).heures).toEqual([]);
  });

  it("refuse un jour passé, une date invalide ou une Variante manquante", async () => {
    expect((await listerCreneauxPourNouvelleReservation(prestationId, null, "2020-01-07")).error).toMatch(
      /passé/,
    );
    expect((await listerCreneauxPourNouvelleReservation(prestationId, null, "2096-02-31")).error).toBe(
      "Date invalide.",
    );
    expect((await listerCreneauxPourNouvelleReservation(coiffageId, null, MARDI)).error).toMatch(
      /variante/i,
    );
  });
});

describe("creerReservationAdmin", () => {
  it("crée la Réservation (Origine salon) et envoie la confirmation, pas la notification praticienne", async () => {
    const resultat = await creerReservationAdmin({
      prestationId: coiffageId,
      varianteId: tressesId,
      jour: MARDI,
      heure: "10:00",
      ...client,
    });
    expect(resultat).toEqual({});

    const { rows } = await pg.query(
      `select heure_fin, prix_centimes, variante_nom, origine, praticienne_id, email
       from reservations where jour = $1`,
      [MARDI],
    );
    expect(rows[0]).toEqual({
      heure_fin: "11:30:00",
      prix_centimes: 7000,
      variante_nom: "Tresses",
      origine: "salon",
      praticienne_id: PRATICIENNE_ID,
      email: "mariam@test.fr",
    });
    expect(envoyerConfirmation).toHaveBeenCalledTimes(1);
    expect(vi.mocked(envoyerConfirmation).mock.calls[0][0]).toMatchObject({
      prestationNom: "Coiffage nouvelle resa – Tresses",
      email: "mariam@test.fr",
    });
    expect(envoyerNotificationPraticienne).not.toHaveBeenCalled();
  });

  it("sans email : la Réservation est créée et aucun email ne part", async () => {
    const resultat = await creerReservationAdmin({
      prestationId,
      jour: MARDI,
      heure: "14:00",
      ...client,
      email: "",
    });
    expect(resultat).toEqual({});
    const { rows } = await pg.query(`select email from reservations where jour = $1`, [MARDI]);
    expect(rows[0].email).toBeNull();
    // envoyerConfirmation ne fait rien sans email (testé dans reservation-emails.test.ts).
    expect(vi.mocked(envoyerConfirmation).mock.calls[0][0].email).toBeNull();
  });

  it("signale un Créneau pris entre-temps (conflit, ADR-0001)", async () => {
    await pg.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin)
       values ($1, $2, 'Autre', 'autre@test.fr', $3, '15:30', '16:30')`,
      [PRATICIENNE_ID, prestationId, MARDI],
    );
    const resultat = await creerReservationAdmin({ prestationId, jour: MARDI, heure: "15:00", ...client });
    expect(resultat.conflit).toBe(true);
    expect(envoyerConfirmation).not.toHaveBeenCalled();
  });

  it("valide la saisie avant d'écrire", async () => {
    const base = { prestationId, jour: MARDI, heure: "10:00", ...client };
    expect((await creerReservationAdmin({ ...base, nom: " " })).error).toMatch(/nom/i);
    expect((await creerReservationAdmin({ ...base, email: "", telephone: "" })).error).toMatch(
      /email ou un téléphone/i,
    );
    expect((await creerReservationAdmin({ ...base, email: "pas-un-email" })).error).toMatch(/email/i);
    expect((await creerReservationAdmin({ ...base, heure: "25:00" })).error).toMatch(/créneau/i);
    expect((await creerReservationAdmin({ ...base, jour: "2020-01-07" })).error).toMatch(/passé/);
    expect((await creerReservationAdmin({ ...base, prestationId: coiffageId })).error).toMatch(
      /variante/i,
    );
    expect((await creerReservationAdmin({ ...base, prestationId: "pas-un-uuid" })).error).toMatch(
      /soin/i,
    );
    const { rows } = await pg.query(`select count(*)::int as n from reservations where jour = $1`, [
      MARDI,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it("refuse sans session", async () => {
    const connectee = session;
    session = creerClientSupabase(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
    });
    try {
      expect(
        (await creerReservationAdmin({ prestationId, jour: MARDI, heure: "10:00", ...client })).error,
      ).toMatch(/session/);
      expect((await listerCreneauxPourNouvelleReservation(prestationId, null, MARDI)).error).toMatch(
        /session/,
      );
    } finally {
      session = connectee;
    }
  });
});
