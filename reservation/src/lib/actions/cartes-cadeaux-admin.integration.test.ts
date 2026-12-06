// @vitest-environment node
// Actions admin des Cartes cadeaux (ADR-0011) exécutées pour de vrai : session
// de la praticienne du seed (supabase-js connecté), base de test locale
// (`npm run db:test:start`), jamais de mock de la base (ADR-0007). Seuls sont
// simulés le cache Next (hors requête) et l'envoi d'email (Resend).
// Base partagée : chaque test crée ses propres cartes et les supprime à la fin.
import { readFileSync } from "node:fs";
import { createClient as creerClientSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/carte-cadeau-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/carte-cadeau-emails")>()),
  envoyerCarteCadeau: vi.fn(async () => {}),
}));

const { envoyerCarteCadeau } = await import("@/lib/notify/carte-cadeau-emails");
const { marquerCarteRemboursee, prolongerCarte, renvoyerEmailCarte, vendreCarteAuSalon } =
  await import("./cartes-cadeaux-admin");

let pg: Client;
let categorieId: string;
let prestationId: string;
const cartesCreees: string[] = [];

beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION_STRING });
  await pg.connect();

  session = creerClientSupabase(
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    { auth: { persistSession: false } },
  );
  const { error } = await session.auth.signInWithPassword({
    email: "praticienne@stigey.fr",
    password: "stigey-dev-2026",
  });
  if (error) throw error;

  const cat = await pg.query(
    `insert into categories_prestations (nom) values ('Test actions cartes') returning id`,
  );
  categorieId = cat.rows[0].id;
  const presta = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa test actions', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = presta.rows[0].id;
});

afterAll(async () => {
  if (cartesCreees.length > 0) {
    await pg.query(`delete from reservations where carte_cadeau_id = any($1)`, [cartesCreees]);
    await pg.query(`delete from cartes_cadeaux where id = any($1)`, [cartesCreees]);
  }
  await pg.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from prestations where id = $1`, [prestationId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut();
});

beforeEach(() => {
  vi.mocked(envoyerCarteCadeau).mockClear();
});

// Carte vendue au salon, valable jusqu'à `valableJusquAu` (date SQL).
async function creerCarte({
  valableJusquAu = "current_date + 30",
  email = null as string | null,
} = {}): Promise<string> {
  const { rows } = await pg.query(
    `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
       acheteur_nom, acheteur_email, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
     values ($1, 'Head spa test actions', 60, 6500, 'Paul Durand', $2, 'Léa Durand', 'Paul',
       ${valableJusquAu}, 'salon')
     returning id`,
    [prestationId, email],
  );
  cartesCreees.push(rows[0].id);
  return rows[0].id as string;
}

async function lireCarte(id: string) {
  const { rows } = await pg.query(
    `select to_char(valable_jusqu_au, 'YYYY-MM-DD') as fin, remboursee, acheteur_email, etat
     from cartes_cadeaux_etat where id = $1`,
    [id],
  );
  return rows[0] as { fin: string; remboursee: boolean; acheteur_email: string | null; etat: string };
}

// Réservation active liée : la carte passe à « utilisée ».
async function utiliser(carteId: string) {
  const jour = `2097-0${1 + Math.floor(Math.random() * 9)}-${String(10 + Math.floor(Math.random() * 18))}`;
  await pg.query(
    `insert into reservations
       (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin, statut, carte_cadeau_id)
     values ($1, $2, 'Léa Durand', 'lea@test.fr', $3, '06:00', '07:00', 'confirmee', $4)`,
    [PRATICIENNE_ID, prestationId, jour, carteId],
  );
}

function decalerJours(iso: string, jours: number): string {
  const [a, m, j] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + jours)).toISOString().slice(0, 10);
}

describe("prolongerCarte", () => {
  it("repousse la fin de validité à une date plus tardive", async () => {
    const id = await creerCarte();
    const nouvelle = decalerJours((await lireCarte(id)).fin, 60);

    expect(await prolongerCarte(id, nouvelle)).toEqual({});
    expect((await lireCarte(id)).fin).toBe(nouvelle);
  });

  it("refuse une date antérieure ou égale à la fin actuelle", async () => {
    const id = await creerCarte();
    const { fin } = await lireCarte(id);

    expect((await prolongerCarte(id, decalerJours(fin, -1))).error).toMatch(/postérieure/);
    expect((await prolongerCarte(id, fin)).error).toMatch(/postérieure/);
    expect((await lireCarte(id)).fin).toBe(fin);
  });

  it("remet une carte expirée à valide", async () => {
    const id = await creerCarte({ valableJusquAu: "current_date - 3" });
    expect((await lireCarte(id)).etat).toBe("expiree");

    const { fin } = await lireCarte(id);
    expect(await prolongerCarte(id, decalerJours(fin, 90))).toEqual({});
    expect((await lireCarte(id)).etat).toBe("valide");
  });

  it("refuse une date invalide", async () => {
    const id = await creerCarte();
    expect((await prolongerCarte(id, "2099-02-31")).error).toBe("Date invalide.");
    expect((await prolongerCarte(id, "demain")).error).toBe("Date invalide.");
  });
});

describe("marquerCarteRemboursee", () => {
  it("rembourse une carte valide", async () => {
    const id = await creerCarte();

    expect(await marquerCarteRemboursee(id)).toEqual({});
    expect(await lireCarte(id)).toMatchObject({ remboursee: true, etat: "remboursee" });
  });

  it("rembourse une carte expirée", async () => {
    const id = await creerCarte({ valableJusquAu: "current_date - 3" });

    expect(await marquerCarteRemboursee(id)).toEqual({});
    expect((await lireCarte(id)).etat).toBe("remboursee");
  });

  it("refuse une carte utilisée", async () => {
    const id = await creerCarte();
    await utiliser(id);

    expect((await marquerCarteRemboursee(id)).error).toMatch(/déjà servi/);
    expect(await lireCarte(id)).toMatchObject({ remboursee: false, etat: "utilisee" });
  });

  it("une carte remboursée ne se prolonge plus", async () => {
    const id = await creerCarte();
    await marquerCarteRemboursee(id);

    const { fin } = await lireCarte(id);
    expect((await prolongerCarte(id, decalerJours(fin, 30))).error).toMatch(/remboursée/);
  });
});

describe("renvoyerEmailCarte", () => {
  it("corrige l'adresse de l'acheteur puis envoie la carte avec son PDF", async () => {
    const id = await creerCarte({ email: "paul@ancien.fr" });

    expect(await renvoyerEmailCarte(id, " paul@nouveau.fr ")).toEqual({});
    expect((await lireCarte(id)).acheteur_email).toBe("paul@nouveau.fr");

    expect(envoyerCarteCadeau).toHaveBeenCalledTimes(1);
    const [carte, pdf] = vi.mocked(envoyerCarteCadeau).mock.calls[0];
    expect(carte.acheteurEmail).toBe("paul@nouveau.fr");
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("refuse une adresse invalide sans rien envoyer", async () => {
    const id = await creerCarte({ email: "paul@ancien.fr" });

    expect((await renvoyerEmailCarte(id, "paul@")).error).toBe("Adresse email invalide.");
    expect((await lireCarte(id)).acheteur_email).toBe("paul@ancien.fr");
    expect(envoyerCarteCadeau).not.toHaveBeenCalled();
  });
});

describe("vendreCarteAuSalon", () => {
  it("crée une carte au tarif actuel du soin, email facultatif", async () => {
    const resultat = await vendreCarteAuSalon({
      prestationId,
      varianteId: null,
      acheteurNom: "Nora Benali",
      acheteurEmail: "",
      acheteurTelephone: null,
      beneficiaireNom: "Yasmine Benali",
      offertPar: "Nora",
    });

    expect(resultat.error).toBeUndefined();
    expect(resultat.numero).toMatch(/^STG-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
    cartesCreees.push(resultat.carteId!);

    const { rows } = await pg.query(
      `select origine, prix_centimes, acheteur_email from cartes_cadeaux where id = $1`,
      [resultat.carteId],
    );
    expect(rows[0]).toEqual({ origine: "salon", prix_centimes: 6500, acheteur_email: null });
  });

  it("refuse un formulaire incomplet", async () => {
    const resultat = await vendreCarteAuSalon({
      prestationId,
      varianteId: null,
      acheteurNom: "Nora Benali",
      acheteurEmail: "",
      beneficiaireNom: "   ",
      offertPar: "Nora",
    });
    expect(resultat.error).toMatch(/bénéficiaire/);
  });
});

describe("sans session", () => {
  it("toute action est refusée", async () => {
    const id = await creerCarte();
    const connectee = session;
    session = creerClientSupabase(
      SUPABASE_URL,
      SUPABASE_ANON_KEY,
      { auth: { persistSession: false } },
    );
    try {
      expect((await marquerCarteRemboursee(id)).error).toMatch(/session/);
      expect((await prolongerCarte(id, "2099-01-01")).error).toMatch(/session/);
    } finally {
      session = connectee;
    }
    expect((await lireCarte(id)).remboursee).toBe(false);
  });
});
