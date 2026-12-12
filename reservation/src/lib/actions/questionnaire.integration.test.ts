// @vitest-environment node
// Questionnaire par Prestation (ADR-0014), de bout en bout côté serveur :
// enregistrement par la praticienne, lecture publique, réponses envoyées par
// le tunnel public, réponses précédentes du même email dans l'admin. Actions
// exécutées pour de vrai contre la base locale (`npm run db:test:start`),
// jamais de mock de la base (ADR-0007). Seuls sont simulés le cache Next et
// l'envoi d'email. Base partagée : le test crée ses données et les supprime.
import { readFileSync } from "node:fs";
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
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const JOUR = jourDeTest(55);

let session: SupabaseClient;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session }));
vi.mock("@/lib/notify/reservation-emails", async (original) => ({
  ...(await original<typeof import("@/lib/notify/reservation-emails")>()),
  envoyerConfirmation: vi.fn(async () => {}),
  envoyerNotificationPraticienne: vi.fn(async () => {}),
}));

const { enregistrerPrestation } = await import("./prestations-admin");
const { creerReservation } = await import("./reservations-publiques");
const { listerReponsesPrecedentes } = await import("./reservations-admin");
const { getPrestation } = await import("@/lib/data/prestations");

let pg: Client;
let categorieId: string;
let prestationId: string;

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
    `insert into categories_prestations (nom) values ('Test questionnaire') returning id`,
  );
  categorieId = cat.rows[0].id;
});

afterAll(async () => {
  if (prestationId) {
    await pg.query(`delete from reservations where prestation_id = $1`, [prestationId]);
    await pg.query(`delete from questions_prestations where prestation_id = $1`, [prestationId]);
    await pg.query(`delete from prestations where id = $1`, [prestationId]);
  }
  await pg.query(`delete from categories_prestations where id = $1`, [categorieId]);
  await pg.end();
  await session?.auth.signOut({ scope: "local" });
});

const PRESTATION = {
  nom: "Head spa questionnaire",
  dureeMinutes: 60,
  prixCentimes: 5000,
  variantes: [],
  accroche: "",
  description: "",
  cible: "",
  miseEnAvant: false,
  image: "",
};

describe("questionnaire de bout en bout", () => {
  it("la praticienne enregistre les questions ; le public les lit dans l'ordre", async () => {
    expect(
      await enregistrerPrestation({
        ...PRESTATION,
        categorieId,
        questions: [
          { libelle: "Longueur de vos cheveux", type: "choix_unique", choix: ["Courts", "Longs"], obligatoire: true },
          { libelle: "Première visite ?", type: "oui_non", choix: [], obligatoire: false },
        ],
      }),
    ).toEqual({});
    const { rows } = await pg.query(`select id from prestations where categorie_id = $1`, [categorieId]);
    prestationId = rows[0].id;

    const prestation = await getPrestation(prestationId);
    expect(prestation?.questions.map((q) => [q.libelle, q.type, q.obligatoire])).toEqual([
      ["Longueur de vos cheveux", "choix_unique", true],
      ["Première visite ?", "oui_non", false],
    ]);
  });

  it("le tunnel public impose la question obligatoire, puis fige les réponses", async () => {
    const [longueur, premiere] = (await getPrestation(prestationId))!.questions;
    const base = {
      prestationId,
      jour: JOUR,
      heure: "10:00",
      nom: "Nadia",
      email: "Nadia@Mail.fr",
      telephone: "",
    };

    const refus = await creerReservation({ ...base, reponses: { [premiere.id]: true } });
    expect(refus).toMatchObject({ ok: false, erreur: expect.stringContaining("rechargez la page") });

    const ok = await creerReservation({
      ...base,
      reponses: { [longueur.id]: "Longs", [premiere.id]: true },
    });
    expect(ok.ok).toBe(true);
    const { rows } = await pg.query(
      `select reponses from reservations where prestation_id = $1 and jour = $2`,
      [prestationId, JOUR],
    );
    expect(rows[0].reponses).toEqual([
      { question: "Longueur de vos cheveux", type: "choix_unique", valeur: "Longs" },
      { question: "Première visite ?", type: "oui_non", valeur: true },
    ]);
  });

  it("l'admin retrouve les réponses précédentes du même email, casse ignorée", async () => {
    const { rows } = await pg.query(
      `insert into reservations (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin, reponses)
       values ($1, $2, 'Nadia', 'nadia@mail.fr', $3, '15:00', '16:00', '[]'),
              ($1, $2, 'Autre', 'nadia_x@mail.fr', $3, '17:00', '18:00',
               '[{"question": "Q", "type": "texte", "valeur": "autre"}]')
       returning id`,
      [PRATICIENNE_ID, prestationId, JOUR],
    );
    const nouvelle = rows[0].id;

    const resultat = await listerReponsesPrecedentes(nouvelle);
    expect(resultat.error).toBeUndefined();
    expect(resultat.reservations?.map((r) => [r.jour, r.prestation, r.reponses.length])).toEqual([
      [JOUR, "Head spa questionnaire", 2],
    ]);
  });
});
