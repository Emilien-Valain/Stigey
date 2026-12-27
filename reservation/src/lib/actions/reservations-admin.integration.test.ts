// @vitest-environment node
// Report d'une Réservation réglée par Carte cadeau (ADR-0011) : la durée reste
// celle figée par la carte, pas la durée actuelle du catalogue. Actions
// exécutées pour de vrai avec la session de la praticienne du seed, contre la
// base locale (`npm run db:test:start`), jamais de mock de la base (ADR-0007).
// Seuls sont simulés le cache Next (hors requête) et l'envoi d'email.
// Base partagée : le test crée ses propres données et les supprime à la fin.
import { readFileSync } from "node:fs";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerReport: vi.fn(async () => {}),
  envoyerAnnulation: vi.fn(async () => {}),
}));

const { annulerReservation, reporterReservation, listerCreneauxPourReport } = await import(
  "./reservations-admin"
);
const { envoyerAnnulation } = await import("@/lib/notify/reservation-emails");

let pg: Client;
let categorieId: string;
let prestationId: string;
let carteId: string;
let carteCourteId: string;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION_STRING });
  await pg.connect();

  session = creerClientSupabase(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { error } = await session.auth.signInWithPassword({
    email: "praticienne@stigey.fr",
    password: "stigey-dev-2026",
  });
  if (error) throw error;

  const cat = await pg.query(
    `insert into categories_prestations (nom) values ('Test report carte') returning id`,
  );
  categorieId = cat.rows[0].id;
  // Catalogue : 60 min. La carte, achetée avant un changement de durée, porte 90 min.
  const presta = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa test report', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = presta.rows[0].id;
  const carte = await pg.query(
    `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
     values ($1, 'Head spa test report', 90, 8000, 'Paul Durand', 'Léa Durand', 'Paul',
       date '2099-12-31', 'salon')
     returning id`,
    [prestationId],
  );
  carteId = carte.rows[0].id;
  // Carte qui expire dans 3 jours : sert aux tests de fin de validité.
  const courte = await pg.query(
    `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
     values ($1, 'Head spa test report', 60, 6500, 'Paul Durand', 'Léa Durand', 'Paul',
       (now() at time zone 'Europe/Paris')::date + 3, 'salon')
     returning id, valable_jusqu_au::text`,
    [prestationId],
  );
  carteCourteId = courte.rows[0].id;
});

afterAll(async () => {
  await pg.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from cartes_cadeaux where id = any($1)`, [[carteId, carteCourteId]]);
  await pg.query(`delete from prestations where id = $1`, [prestationId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  // Portée locale : une déconnexion globale révoquerait la session des autres
  // fichiers de tests connectés en parallèle avec le même compte.
  await session?.auth.signOut({ scope: "local" });
});

async function reserver(
  jour: string,
  debut: string,
  fin: string,
  avecCarte: boolean,
  carte: string = carteId,
): Promise<string> {
  const { rows } = await pg.query(
    `insert into reservations
       (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin, carte_cadeau_id)
     values ($1, $2, 'Léa Durand', 'lea@test.fr', $3, $4, $5, $6)
     returning id`,
    [PRATICIENNE_ID, prestationId, jour, debut, fin, avecCarte ? carte : null],
  );
  return rows[0].id as string;
}

async function annuler(id: string) {
  await pg.query(`update reservations set statut = 'annulee' where id = $1`, [id]);
}

async function heureFin(id: string): Promise<string> {
  const { rows } = await pg.query(`select heure_fin from reservations where id = $1`, [id]);
  return rows[0].heure_fin as string;
}

// Heure de fermeture (en minutes) par jour de la semaine, d'après la base.
async function fermetures(): Promise<Map<number, number>> {
  const { rows } = await pg.query(
    `select jour_semaine, extract(epoch from heure_fin)::int / 60 as fin
     from disponibilites_recurrentes where ouvert`,
  );
  return new Map(rows.map((r) => [r.jour_semaine as number, r.fin as number]));
}

function enMinutes(heure: string): number {
  const [h, m] = heure.split(":").map(Number);
  return h * 60 + m;
}

describe("annulerReservation", () => {
  it("annulée plusieurs fois (en même temps puis après) : un seul email", async () => {
    const id = await reserver("2098-07-22", "10:00", "11:00", false);
    vi.mocked(envoyerAnnulation).mockClear();

    await Promise.all([annulerReservation(id), annulerReservation(id)]);
    await annulerReservation(id);

    expect(envoyerAnnulation).toHaveBeenCalledTimes(1);
    const { rows } = await pg.query(`select statut, ics_sequence from reservations where id = $1`, [id]);
    expect(rows[0]).toEqual({ statut: "annulee", ics_sequence: 1 });
  });
});

describe("reporterReservation", () => {
  it("Réservation réglée par carte : garde la durée figée de la carte (90 min)", async () => {
    const id = await reserver("2098-07-08", "10:00", "11:30", true);
    try {
      expect(await reporterReservation(id, "2098-07-09", "14:00")).toEqual({ ok: true });
      expect(await heureFin(id)).toBe("15:30:00");
    } finally {
      await annuler(id); // libère la carte pour les autres tests
    }
  });

  it("Réservation ordinaire : prend la durée actuelle du catalogue (60 min)", async () => {
    const id = await reserver("2098-07-15", "10:00", "11:30", false);

    expect(await reporterReservation(id, "2098-07-16", "14:00")).toEqual({ ok: true });
    expect(await heureFin(id)).toBe("15:00:00");
  });
});

describe("listerCreneauxPourReport", () => {
  it("Réservation réglée par carte : les Créneaux tiennent compte des 90 min de la carte", async () => {
    const fin = await fermetures();
    const avecCarte = await reserver("2098-08-05", "10:00", "11:30", true);
    const ordinaire = await reserver("2098-08-06", "10:00", "11:00", false);

    const creneauxCarte = await listerCreneauxPourReport(avecCarte, 14, 1000).finally(() => annuler(avecCarte));
    const creneauxOrdinaires = await listerCreneauxPourReport(ordinaire, 14, 1000);

    const depasse = (duree: number) => (c: { jour: string; heure: string }) =>
      enMinutes(c.heure) + duree > (fin.get(new Date(`${c.jour}T12:00:00`).getDay()) ?? 0);

    expect(creneauxCarte.length).toBeGreaterThan(0);
    // 90 min doivent tenir avant la fermeture...
    expect(creneauxCarte.filter(depasse(90))).toEqual([]);
    // ... alors qu'une Réservation de 60 min a des Créneaux en fin de journée.
    expect(creneauxOrdinaires.filter(depasse(90)).length).toBeGreaterThan(0);
  });
});

describe("fin de validité de la carte (ADR-0011)", () => {
  async function finCourte(): Promise<string> {
    const { rows } = await pg.query(`select valable_jusqu_au::text as d from cartes_cadeaux where id = $1`, [
      carteCourteId,
    ]);
    return rows[0].d as string;
  }

  it("reporterReservation refuse un jour après la fin de validité", async () => {
    const fin = await finCourte();
    const id = await reserver(fin, "05:00", "06:00", true, carteCourteId);
    try {
      const resultat = await reporterReservation(id, "2098-07-09", "14:00");
      expect(resultat).toMatchObject({ ok: false, conflit: false });
      expect(await pg.query(`select jour::text from reservations where id = $1`, [id])).toMatchObject({
        rows: [{ jour: fin }],
      });
    } finally {
      await annuler(id);
    }
  });

  it("listerCreneauxPourReport ne propose rien après la fin de validité", async () => {
    const fin = await finCourte();
    const id = await reserver(fin, "06:00", "07:00", true, carteCourteId);
    try {
      const creneaux = await listerCreneauxPourReport(id, 14, 1000);
      expect(creneaux.filter((c) => c.jour > fin)).toEqual([]);
    } finally {
      await annuler(id);
    }
  });
});
