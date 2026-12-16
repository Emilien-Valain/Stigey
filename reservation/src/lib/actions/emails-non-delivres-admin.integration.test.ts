// @vitest-environment node
// Actions admin des emails non délivrés (ADR-0015), exécutées pour de vrai :
// session de la praticienne du seed, base locale (`npm run db:test:start`,
// ADR-0007). Seuls sont simulés le cache Next et l'envoi des emails.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { jourDeTest } from "@/lib/jour-de-test";

function variableLocale(nom: string): string {
  if (process.env[nom]) return process.env[nom];
  const exemple = readFileSync(new URL("../../../.env.local.example", import.meta.url), "utf8");
  const valeur = exemple.match(new RegExp(`^${nom}=(.+)$`, "m"))?.[1]?.trim();
  if (!valeur) throw new Error(`${nom} introuvable`);
  return valeur;
}

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const A_VENIR = jourDeTest(68);

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/carte-cadeau-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/carte-cadeau-emails")>()),
  envoyerCarteCadeau: vi.fn(async () => "envoye" as const),
}));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerConfirmation: vi.fn(async () => "envoye" as const),
  envoyerAnnulation: vi.fn(async () => "envoye" as const),
  envoyerRappel: vi.fn(async () => "envoye" as const),
}));

const { envoyerCarteCadeau } = await import("@/lib/notify/carte-cadeau-emails");
const { envoyerConfirmation, envoyerAnnulation } = await import("@/lib/notify/reservation-emails");
const { marquerEmailTraite, renvoyerEmailNonDelivre } = await import("./emails-non-delivres-admin");

let pg: Client;
let categorieId: string;
let prestationId: string;

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION_STRING });
  await pg.connect();
  session = creerClientSupabase(
    variableLocale("NEXT_PUBLIC_SUPABASE_URL"),
    variableLocale("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    { auth: { persistSession: false } },
  );
  const { error } = await session.auth.signInWithPassword({
    email: "praticienne@stigey.fr",
    password: "stigey-dev-2026",
  });
  if (error) throw error;

  const cat = await pg.query(
    `insert into categories_prestations (nom) values ('Rebonds actions ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa rebonds actions', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await pg.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from prestations where id = $1`, [prestationId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

beforeEach(() => {
  vi.mocked(envoyerConfirmation).mockClear();
  vi.mocked(envoyerAnnulation).mockClear();
  vi.mocked(envoyerCarteCadeau).mockClear();
});

let heure = 8;
async function creerReservation(statut = "confirmee"): Promise<string> {
  const h = String(heure++).padStart(2, "0");
  const { rows } = await pg.query(
    `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin, statut)
     values ($1, $2, 'Nadia Ben Salem', 'nadia@mail.fr', $3, $4, $5, $6) returning id`,
    [PRATICIENNE_ID, prestationId, A_VENIR, `${h}:00`, `${h}:45`, statut],
  );
  return rows[0].id;
}

async function noter(type: string, cible: { reservationId?: string; carteId?: string }): Promise<string> {
  const { rows } = await pg.query(
    `insert into emails_non_delivres (type, reservation_id, carte_id, adresse, sujet)
     values ($1, $2, $3, 'nadia@mail.fr', 'Sujet') returning id`,
    [type, cible.reservationId ?? null, cible.carteId ?? null],
  );
  return rows[0].id;
}

const existe = async (id: string) =>
  (await pg.query(`select 1 from emails_non_delivres where id = $1`, [id])).rowCount === 1;

describe("emails non délivrés : actions de la praticienne", () => {
  it("corrige l'adresse de la Réservation, renvoie la confirmation et efface le refus", async () => {
    const resa = await creerReservation();
    const id = await noter("confirmation", { reservationId: resa });

    expect(await renvoyerEmailNonDelivre(id, " nadia@gmail.com ")).toEqual({});
    expect(envoyerConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ id: resa, email: "nadia@gmail.com", prestationNom: "Head spa rebonds actions" }),
    );
    const { rows } = await pg.query(`select email from reservations where id = $1`, [resa]);
    expect(rows[0].email).toBe("nadia@gmail.com");
    expect(await existe(id)).toBe(false);
  });

  it("le Report se renvoie comme la confirmation, l'annulation comme une annulation", async () => {
    const reportee = await creerReservation();
    const r1 = await noter("report", { reservationId: reportee });
    expect(await renvoyerEmailNonDelivre(r1, "nadia@mail.fr")).toEqual({});
    expect(envoyerConfirmation).toHaveBeenCalledTimes(1);

    const annulee = await creerReservation("annulee");
    const r2 = await noter("annulation", { reservationId: annulee });
    expect(await renvoyerEmailNonDelivre(r2, "nadia@mail.fr")).toEqual({});
    expect(envoyerAnnulation).toHaveBeenCalledTimes(1);
  });

  it("échec d'envoi : le refus reste, avec un message", async () => {
    const resa = await creerReservation();
    const id = await noter("confirmation", { reservationId: resa });
    vi.mocked(envoyerConfirmation).mockResolvedValueOnce("echec");
    expect((await renvoyerEmailNonDelivre(id, "nadia@mail.fr")).error).toMatch(/pas parti/);
    expect(await existe(id)).toBe(true);
  });

  it("refuse une adresse invalide et une Réservation annulée depuis", async () => {
    const resa = await creerReservation();
    const id = await noter("confirmation", { reservationId: resa });
    expect((await renvoyerEmailNonDelivre(id, "pas-une-adresse")).error).toBe("Adresse email invalide.");
    await pg.query(`update reservations set statut = 'annulee' where id = $1`, [resa]);
    expect((await renvoyerEmailNonDelivre(id, "nadia@mail.fr")).error).toMatch(/plus lieu/);
    expect(envoyerConfirmation).not.toHaveBeenCalled();
  });

  it("carte cadeau : renvoyée à l'adresse corrigée, le refus disparaît", async () => {
    const { rows } = await pg.query(
      `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
         acheteur_nom, acheteur_email, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
       values ($1, 'Head spa', 60, 6500, 'Paul', 'paul@mail.fr', 'Léa', 'Paul', current_date + 30, 'salon')
       returning id`,
      [prestationId],
    );
    const carte = rows[0].id;
    const id = await noter("carte_cadeau", { carteId: carte });

    expect(await renvoyerEmailNonDelivre(id, "paul@gmail.com")).toEqual({});
    expect(envoyerCarteCadeau).toHaveBeenCalledWith(
      expect.objectContaining({ id: carte, acheteurEmail: "paul@gmail.com" }),
      expect.anything(),
    );
    expect(await existe(id)).toBe(false);
  });

  it("« Marquer comme traité » efface le refus", async () => {
    const id = await noter("rappel", { reservationId: await creerReservation() });
    expect(await marquerEmailTraite(id)).toEqual({});
    expect(await existe(id)).toBe(false);
    expect((await renvoyerEmailNonDelivre(id, "nadia@mail.fr")).error).toMatch(/introuvable/);
  });
});
