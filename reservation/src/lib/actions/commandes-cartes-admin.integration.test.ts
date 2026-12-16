// @vitest-environment node
// Lien de paiement d'une Carte cadeau (ADR-0015) : actions admin exécutées
// pour de vrai (session de la praticienne du seed, base locale,
// `npm run db:test:start`, ADR-0007). Seuls sont simulés le cache Next et
// l'envoi des emails.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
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

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/carte-cadeau-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/carte-cadeau-emails")>()),
  envoyerLienPaiement: vi.fn(async () => "envoye" as const),
}));

const { envoyerLienPaiement } = await import("@/lib/notify/carte-cadeau-emails");
const { annulerCommandeCarte, envoyerLienPaiementCarte, renvoyerLienPaiement } = await import(
  "./commandes-cartes-admin"
);

let pg: Client;
let categorieId: string;
let prestationId: string;

beforeAll(async () => {
  process.env.SITE_URL = "https://stigey.test";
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
    `insert into categories_prestations (nom) values ('Commandes ${randomUUID()}') returning id`,
  );
  categorieId = cat.rows[0].id;
  const p = await pg.query(
    `insert into prestations (nom, duree_minutes, prix_centimes, categorie_id)
     values ('Head spa commande', 60, 6500, $1) returning id`,
    [categorieId],
  );
  prestationId = p.rows[0].id;
});

afterAll(async () => {
  await pg.query(`delete from commandes_cartes where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from prestations where id = $1`, [prestationId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_factice";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_factice";
  vi.mocked(envoyerLienPaiement).mockClear();
});

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

const saisie = (champs: Record<string, unknown> = {}) => ({
  prestationId,
  varianteId: null,
  acheteurNom: "Nora Benali",
  acheteurEmail: "nora@exemple.fr",
  acheteurTelephone: "06 12 34 56 78",
  beneficiaireNom: "Yasmine",
  offertPar: "Nora",
  ...champs,
});

async function lire(id: string) {
  const { rows } = await pg.query(
    `select soin_nom, prix_centimes, acheteur_email, etat, lien_envoye_le, expire_le, length(jeton) as jeton
     from commandes_cartes_etat where id = $1`,
    [id],
  );
  return rows[0];
}

describe("lien de paiement d'une carte cadeau", () => {
  it("enregistre la commande au prix du jour et envoie le lien ; aucune carte n'existe encore", async () => {
    const r = await envoyerLienPaiementCarte(saisie());
    expect(r.error).toBeUndefined();
    expect(r.email).toBe("envoye");
    expect(r.lien).toMatch(/^https:\/\/stigey\.test\/carte-cadeau\/payer\/[A-Za-z0-9_-]{32}$/);

    const commande = await lire(r.commandeId!);
    expect(commande).toMatchObject({
      soin_nom: "Head spa commande",
      prix_centimes: 6500,
      acheteur_email: "nora@exemple.fr",
      etat: "en_attente",
      jeton: 32,
    });
    expect(commande.lien_envoye_le).not.toBeNull();
    expect(envoyerLienPaiement).toHaveBeenCalledWith(
      expect.objectContaining({ id: r.commandeId, prixCentimes: 6500 }),
      r.lien,
    );
    const { rowCount } = await pg.query(`select 1 from cartes_cadeaux where prestation_id = $1`, [prestationId]);
    expect(rowCount).toBe(0);
  });

  it("l'email est obligatoire ; fermé sans paiement en ligne configuré", async () => {
    expect((await envoyerLienPaiementCarte(saisie({ acheteurEmail: "" }))).error).toMatch(/email de l'acheteur/);
    expect((await envoyerLienPaiementCarte(saisie({ acheteurEmail: "pas-un-email" }))).error).toBe(
      "Adresse email invalide.",
    );
    delete process.env.STRIPE_SECRET_KEY;
    expect((await envoyerLienPaiementCarte(saisie())).error).toMatch(/pas configuré/);
    expect(envoyerLienPaiement).not.toHaveBeenCalled();
  });

  it("email non parti : la commande reste, sans date d'envoi", async () => {
    vi.mocked(envoyerLienPaiement).mockResolvedValueOnce("echec");
    const r = await envoyerLienPaiementCarte(saisie());
    expect(r.email).toBe("echec");
    expect((await lire(r.commandeId!)).lien_envoye_le).toBeNull();
  });

  it("renvoyer : corrige l'adresse, prolonge un lien expiré de 30 jours, efface un refus", async () => {
    const { commandeId } = await envoyerLienPaiementCarte(saisie());
    await pg.query(`update commandes_cartes set expire_le = now() - interval '1 day' where id = $1`, [commandeId]);
    await pg.query(
      `insert into emails_non_delivres (type, commande_id, adresse) values ('lien_paiement', $1, 'nora@exemple.fr')`,
      [commandeId],
    );
    expect((await lire(commandeId!)).etat).toBe("expiree");

    expect(await renvoyerLienPaiement(commandeId, "nora@gmail.com")).toEqual({});
    const apres = await lire(commandeId!);
    expect(apres.etat).toBe("en_attente");
    expect(apres.acheteur_email).toBe("nora@gmail.com");
    expect(new Date(apres.expire_le).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    const { rowCount } = await pg.query(`select 1 from emails_non_delivres where commande_id = $1`, [commandeId]);
    expect(rowCount).toBe(0);
  });

  it("annuler : le lien ne vaut plus ; une commande annulée ne se renvoie pas", async () => {
    const { commandeId } = await envoyerLienPaiementCarte(saisie());
    expect(await annulerCommandeCarte(commandeId)).toEqual({});
    expect((await lire(commandeId!)).etat).toBe("annulee");
    expect((await renvoyerLienPaiement(commandeId, "nora@exemple.fr")).error).toMatch(/annulée/);
  });

  it("le prix du jour tient compte d'une promotion en cours, figé sur la commande", async () => {
    const promo = await pg.query(
      `insert into promotions (nom, pourcentage, debut, fin)
       values ('Promo commande', 20, current_date - 1, current_date + 1) returning id`,
    );
    await pg.query(`insert into promotions_prestations (promotion_id, prestation_id) values ($1, $2)`, [
      promo.rows[0].id,
      prestationId,
    ]);
    try {
      const { commandeId } = await envoyerLienPaiementCarte(saisie());
      expect((await lire(commandeId!)).prix_centimes).toBe(5200);
    } finally {
      await pg.query(`delete from promotions where id = $1`, [promo.rows[0].id]);
    }
  });
});
