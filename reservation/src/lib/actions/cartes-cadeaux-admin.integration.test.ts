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
  envoyerCarteCadeau: vi.fn(async () => "envoye" as const),
}));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerConfirmation: vi.fn(async () => {}),
  envoyerNotificationPraticienne: vi.fn(async () => {}),
}));
// Lecture réelle ; un test la remplace une fois pour simuler une lecture
// périmée (course entre la vérification de l'action et l'update).
vi.mock("@/lib/data/cartes-cadeaux", async (original) => {
  const reel = await original<typeof import("@/lib/data/cartes-cadeaux")>();
  return { ...reel, getCarteCadeau: vi.fn(reel.getCarteCadeau) };
});

const { envoyerCarteCadeau } = await import("@/lib/notify/carte-cadeau-emails");
const { envoyerConfirmation, envoyerNotificationPraticienne } = await import(
  "@/lib/notify/reservation-emails"
);
const { getCarteCadeau } = await import("@/lib/data/cartes-cadeaux");
const {
  creerReservationDepuisCarte,
  listerCreneauxPourCarte,
  marquerCarteRemboursee,
  prolongerCarte,
  renvoyerEmailCarte,
  vendreCarteAuSalon,
} = await import("./cartes-cadeaux-admin");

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
  await pg.query(`delete from reservations where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from cartes_cadeaux where prestation_id = $1`, [prestationId]);
  await pg.query(`delete from prestations where id = $1`, [prestationId]);
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" }); // pas de révocation des autres sessions de test
});

beforeEach(() => {
  vi.mocked(envoyerCarteCadeau).mockClear();
  vi.mocked(envoyerConfirmation).mockClear();
  vi.mocked(envoyerNotificationPraticienne).mockClear();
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
    `select to_char(valable_jusqu_au, 'YYYY-MM-DD') as fin, remboursee, acheteur_email, etat, carte_envoyee_le
     from cartes_cadeaux_etat where id = $1`,
    [id],
  );
  return rows[0] as {
    fin: string;
    remboursee: boolean;
    acheteur_email: string | null;
    etat: string;
    carte_envoyee_le: Date | null;
  };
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

  it("traduit le refus de la base quand la carte a servi entre la lecture et l'update", async () => {
    const id = await creerCarte();
    const lue = await getCarteCadeau(id);
    await utiliser(id);
    // L'action lit une carte encore valide (lecture faite avant la Réservation).
    vi.mocked(getCarteCadeau).mockResolvedValueOnce(lue);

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

  it("note la date d'envoi quand l'email est parti", async () => {
    const id = await creerCarte({ email: "paul@ancien.fr" });
    expect((await lireCarte(id)).carte_envoyee_le).toBeNull();

    await renvoyerEmailCarte(id, "paul@ancien.fr");
    expect((await lireCarte(id)).carte_envoyee_le).not.toBeNull();
  });

  it("dit clairement quand l'email n'est pas parti", async () => {
    const id = await creerCarte({ email: "paul@ancien.fr" });

    vi.mocked(envoyerCarteCadeau).mockResolvedValueOnce("echec");
    expect((await renvoyerEmailCarte(id, "paul@ancien.fr")).error).toMatch(/n'est pas parti/);
    vi.mocked(envoyerCarteCadeau).mockResolvedValueOnce("non_configure");
    expect((await renvoyerEmailCarte(id, "paul@ancien.fr")).error).toMatch(/pas configuré/);
    expect((await lireCarte(id)).carte_envoyee_le).toBeNull();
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

  it("sans email, n'envoie rien et le dit", async () => {
    const resultat = await vendreCarteAuSalon({
      prestationId,
      varianteId: null,
      acheteurNom: "Nora Benali",
      acheteurEmail: "",
      beneficiaireNom: "Yasmine Benali",
      offertPar: "Nora",
    });
    cartesCreees.push(resultat.carteId!);
    expect(resultat.email).toBe("sans_email");
    expect(envoyerCarteCadeau).not.toHaveBeenCalled();
  });

  it("avec un email, envoie la carte tout de suite et note l'envoi", async () => {
    const resultat = await vendreCarteAuSalon({
      prestationId,
      varianteId: null,
      acheteurNom: "Nora Benali",
      acheteurEmail: "nora@exemple.fr",
      beneficiaireNom: "Yasmine Benali",
      offertPar: "Nora",
    });
    cartesCreees.push(resultat.carteId!);

    expect(resultat.email).toBe("envoye");
    expect(envoyerCarteCadeau).toHaveBeenCalledTimes(1);
    expect(vi.mocked(envoyerCarteCadeau).mock.calls[0][0].numero).toBe(resultat.numero);
    expect((await lireCarte(resultat.carteId!)).carte_envoyee_le).not.toBeNull();
  });

  it("la vente est enregistrée même si l'email échoue", async () => {
    vi.mocked(envoyerCarteCadeau).mockResolvedValueOnce("echec");
    const resultat = await vendreCarteAuSalon({
      prestationId,
      varianteId: null,
      acheteurNom: "Nora Benali",
      acheteurEmail: "nora@exemple.fr",
      beneficiaireNom: "Yasmine Benali",
      offertPar: "Nora",
    });
    cartesCreees.push(resultat.carteId!);

    expect(resultat.error).toBeUndefined();
    expect(resultat.email).toBe("echec");
    expect((await lireCarte(resultat.carteId!)).carte_envoyee_le).toBeNull();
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

// Jours ouverts du seed (mardi 10 h – 19 h), en 2098 : réservés à ce fichier.
const MARDI = "2098-06-03";
const MERCREDI = "2098-06-04";
const JEUDI = "2098-06-05";
const LUNDI_FERME = "2098-06-02";

async function carteFuture(fin = "date '2098-12-31'"): Promise<string> {
  const id = await creerCarte({ valableJusquAu: fin });
  // La carte porte 90 min, la Prestation 60 : seule la durée de la carte compte.
  await pg.query(`update cartes_cadeaux set duree_minutes = 90, prix_centimes = 8000 where id = $1`, [id]);
  return id;
}

describe("listerCreneauxPourCarte", () => {
  it("calcule les Créneaux libres du jour avec la durée de la carte", async () => {
    const id = await carteFuture();
    await pg.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin)
       values ($1, $2, 'Autre', 'autre@test.fr', $3, '12:00', '13:00')`,
      [PRATICIENNE_ID, prestationId, MARDI],
    );

    const { heures, error } = await listerCreneauxPourCarte(id, MARDI);

    expect(error).toBeUndefined();
    expect(heures).toContain("10:00");
    expect(heures).toContain("17:30"); // 17 h 30 + 90 min = 19 h, fermeture
    expect(heures).not.toContain("18:00");
    expect(heures).not.toContain("11:00"); // 11 h – 12 h 30 chevauche 12 h – 13 h
  });

  it("ne propose rien un jour fermé", async () => {
    const id = await carteFuture();
    expect((await listerCreneauxPourCarte(id, LUNDI_FERME)).heures).toEqual([]);
  });

  it("refuse un jour au-delà de la fin de validité", async () => {
    const id = await carteFuture("date '2098-06-03'");
    expect((await listerCreneauxPourCarte(id, MARDI)).heures).not.toEqual([]);
    expect((await listerCreneauxPourCarte(id, MERCREDI)).error).toMatch(/au plus tard/);
  });

  it("refuse un jour passé ou une date invalide", async () => {
    const id = await carteFuture();
    expect((await listerCreneauxPourCarte(id, "2020-01-07")).error).toMatch(/passé/);
    expect((await listerCreneauxPourCarte(id, "2098-02-31")).error).toBe("Date invalide.");
  });
});

describe("creerReservationDepuisCarte", () => {
  const coordonnees = { nom: "Léa Durand", email: "lea@test.fr", telephone: "06 11 22 33 44" };

  it("crée la Réservation, la carte passe à utilisée, la confirmation mentionne la carte", async () => {
    const id = await carteFuture();
    const { rows: carte } = await pg.query(`select numero from cartes_cadeaux where id = $1`, [id]);

    const resultat = await creerReservationDepuisCarte({ carteId: id, jour: MERCREDI, heure: "10:00", ...coordonnees });

    expect(resultat).toEqual({});
    expect((await lireCarte(id)).etat).toBe("utilisee");
    const { rows } = await pg.query(
      `select heure_fin, prix_centimes, praticienne_id from reservations where carte_cadeau_id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ heure_fin: "11:30:00", prix_centimes: 8000, praticienne_id: PRATICIENNE_ID });

    expect(envoyerConfirmation).toHaveBeenCalledTimes(1);
    expect(vi.mocked(envoyerConfirmation).mock.calls[0][0]).toMatchObject({
      carteCadeauNumero: carte[0].numero,
      prestationNom: "Head spa test actions",
      email: "lea@test.fr",
      jour: MERCREDI,
      heureDebut: "10:00:00",
      heureFin: "11:30:00",
    });
    // C'est la praticienne qui crée : pas d'email « nouvelle réservation » (ADR-0012).
    expect(envoyerNotificationPraticienne).not.toHaveBeenCalled();
  });

  it("accepte un bénéficiaire sans email s'il a un téléphone : rien n'est envoyé (ADR-0012)", async () => {
    const id = await carteFuture();
    const resultat = await creerReservationDepuisCarte({
      carteId: id,
      jour: MERCREDI,
      heure: "16:00",
      ...coordonnees,
      email: "",
    });
    expect(resultat).toEqual({});
    const { rows } = await pg.query(
      `select email, telephone, origine from reservations where carte_cadeau_id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ email: null, telephone: "06 11 22 33 44", origine: "salon" });
    // envoyerConfirmation ne fait rien sans email (testé dans reservation-emails.test.ts).
    expect(vi.mocked(envoyerConfirmation).mock.calls[0][0].email).toBeNull();
  });

  it("signale un Créneau pris entre-temps (conflit, ADR-0001)", async () => {
    const id = await carteFuture();
    await pg.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin)
       values ($1, $2, 'Autre', 'autre@test.fr', $3, '15:00', '16:00')`,
      [PRATICIENNE_ID, prestationId, JEUDI],
    );

    const resultat = await creerReservationDepuisCarte({ carteId: id, jour: JEUDI, heure: "14:00", ...coordonnees });

    expect(resultat.conflit).toBe(true);
    expect((await lireCarte(id)).etat).toBe("valide");
    expect(envoyerConfirmation).not.toHaveBeenCalled();
  });

  it("refuse une date au-delà de la fin de validité", async () => {
    const id = await carteFuture("date '2098-06-03'");
    const resultat = await creerReservationDepuisCarte({ carteId: id, jour: MERCREDI, heure: "16:00", ...coordonnees });
    expect(resultat.error).toMatch(/au plus tard/);
    expect((await lireCarte(id)).etat).toBe("valide");
  });

  it("refuse une carte déjà utilisée", async () => {
    const id = await carteFuture();
    await utiliser(id);
    const resultat = await creerReservationDepuisCarte({ carteId: id, jour: JEUDI, heure: "10:00", ...coordonnees });
    expect(resultat.error).toMatch(/n'est plus utilisable/);
  });

  it("exige un email valide ou un téléphone, et un nom", async () => {
    const id = await carteFuture();
    expect(
      (await creerReservationDepuisCarte({ carteId: id, jour: JEUDI, heure: "10:00", ...coordonnees, email: "pas-un-email" }))
        .error,
    ).toMatch(/email/i);
    expect(
      (
        await creerReservationDepuisCarte({
          carteId: id,
          jour: JEUDI,
          heure: "10:00",
          ...coordonnees,
          email: "",
          telephone: " ",
        })
      ).error,
    ).toMatch(/email ou un téléphone/i);
    expect(
      (await creerReservationDepuisCarte({ carteId: id, jour: JEUDI, heure: "10:00", ...coordonnees, nom: " " })).error,
    ).toMatch(/nom/i);
    expect(
      (await creerReservationDepuisCarte({ carteId: id, jour: JEUDI, heure: "25:00", ...coordonnees })).error,
    ).toMatch(/créneau/i);
    expect((await lireCarte(id)).etat).toBe("valide");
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
      expect((await listerCreneauxPourCarte(id, MARDI)).error).toMatch(/session/);
      expect(
        (await creerReservationDepuisCarte({ carteId: id, jour: MARDI, heure: "10:00", nom: "A", email: "a@b.fr" }))
          .error,
      ).toMatch(/session/);
    } finally {
      session = connectee;
    }
    expect((await lireCarte(id)).remboursee).toBe(false);
  });
});
