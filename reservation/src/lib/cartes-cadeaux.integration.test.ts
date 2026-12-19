// Carte cadeau (CONTEXT.md : Carte cadeau, Offrable ; ADR-0011) : règles portées
// par la base — enregistrement idempotent après paiement Stripe, numéro unique,
// soin figé à l'achat, validité de 6 mois, état calculé par la vue
// cartes_cadeaux_etat, une seule Réservation active par carte, droits d'accès.
// Test d'intégration contre le vrai Postgres de test local
// (`npm run db:test:start`), jamais de mock de la DB (ADR-0007).
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { versCarteCadeau, type LigneCarteCadeau } from "@/lib/data/cartes-cadeaux";

const CONNECTION_STRING = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const PRATICIENNE_ID = "11111111-1111-4111-8111-111111111111";
const JOUR = "2099-03-03"; // date hors seed, dédiée à ce test
const FORMAT_NUMERO = /^STG-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/;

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

type Role = "anon" | "authenticated" | "service_role";

async function commeRole<T>(role: Role, action: () => Promise<T>): Promise<T> {
  // SAVEPOINT : voir catalogue.integration.test.ts (échec attendu sous un rôle).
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

async function echoue<T>(action: () => Promise<T>): Promise<T> {
  await client.query("savepoint refus");
  try {
    return await action();
  } catch (erreur) {
    await client.query("rollback to savepoint refus");
    throw erreur;
  }
}

async function creerCategorie(): Promise<string> {
  const { rows } = await client.query(
    `insert into categories_prestations (nom) values ('Cartes') returning id`,
  );
  return rows[0].id as string;
}

type VarianteEntree = { nom: string; duree_minutes: number; prix_centimes: number };

async function enregistrerPrestation(
  categorieId: string,
  {
    id = null,
    nom = "Head spa",
    variantes = [],
    offrable,
  }: { id?: string | null; nom?: string; variantes?: VarianteEntree[]; offrable?: boolean } = {},
): Promise<string> {
  const donnees: Record<string, unknown> = {
    nom,
    categorie_id: categorieId,
    duree_minutes: 75,
    prix_centimes: 7500,
    accroche: "",
    description: "",
    cible: "",
    mise_en_avant: false,
    image_url: "",
  };
  if (offrable !== undefined) donnees.offrable = offrable;
  const { rows } = await client.query(
    `select enregistrer_prestation($1, $2::jsonb, $3::jsonb) as id`,
    [id, JSON.stringify(donnees), JSON.stringify(variantes)],
  );
  return rows[0].id as string;
}

async function premiereVariante(prestationId: string): Promise<string> {
  const { rows } = await client.query(
    `select id from variantes_prestations where prestation_id = $1 order by ordre limit 1`,
    [prestationId],
  );
  return rows[0].id as string;
}

let compteurSession = 0;

async function enregistrerPayee(
  prestationId: string,
  {
    sessionId = `cs_test_${++compteurSession}`,
    varianteId = null,
    prix = 7500,
  }: { sessionId?: string; varianteId?: string | null; prix?: number } = {},
) {
  const { rows } = await client.query(
    `select * from enregistrer_carte_payee($1, $2, $3, $4, 'Marie Dupont', 'marie@test.fr',
       '06 00 00 00 00', 'Julie Martin', 'Marie')`,
    [sessionId, prestationId, varianteId, prix],
  );
  return rows[0];
}

async function etat(carteId: string): Promise<{ etat: string; reservation_id: string | null }> {
  const { rows } = await client.query(
    `select etat, reservation_id from cartes_cadeaux_etat where id = $1`,
    [carteId],
  );
  return rows[0];
}

async function reserverAvecCarte(prestationId: string, carteId: string, heure = "09:00", statut = "confirmee") {
  const [h, m] = heure.split(":").map(Number);
  const fin = `${String(h + 1).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const { rows } = await client.query(
    `insert into reservations
       (praticienne_id, prestation_id, nom, email, jour, heure_debut, heure_fin, statut, carte_cadeau_id)
     values ($1, $2, 'Julie Martin', 'julie@test.fr', $3, $4, $5, $6, $7)
     returning id`,
    [PRATICIENNE_ID, prestationId, JOUR, heure, fin, statut, carteId],
  );
  return rows[0].id as string;
}

describe("enregistrer_carte_payee() (webhook Stripe)", () => {
  it("est idempotente : deux appels avec la même session donnent une seule carte", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    const premiere = await enregistrerPayee(prestation, { sessionId: "cs_test_idem" });
    const seconde = await enregistrerPayee(prestation, { sessionId: "cs_test_idem" });

    expect(seconde.id).toBe(premiere.id);
    expect(seconde.numero).toBe(premiere.numero);
    const { rows } = await client.query(
      `select count(*)::int as n from cartes_cadeaux where stripe_checkout_session_id = 'cs_test_idem'`,
    );
    expect(rows[0].n).toBe(1);
  });

  it("enregistre une carte en ligne, avec le montant payé et les coordonnées de l'acheteur", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    const carte = await enregistrerPayee(prestation, { prix: 7000 });

    expect(carte).toMatchObject({
      prestation_id: prestation,
      variante_id: null,
      soin_nom: "Head spa",
      duree_minutes: 75,
      prix_centimes: 7000,
      acheteur_nom: "Marie Dupont",
      acheteur_email: "marie@test.fr",
      acheteur_telephone: "06 00 00 00 00",
      beneficiaire_nom: "Julie Martin",
      offert_par: "Marie",
      origine: "en_ligne",
      remboursee: false,
    });
  });

  it("donne un numéro STG-XXXX au bon format, différent pour chaque carte", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    const numeros: string[] = [];
    for (let i = 0; i < 20; i++) numeros.push((await enregistrerPayee(prestation)).numero);

    for (const numero of numeros) expect(numero).toMatch(FORMAT_NUMERO);
    expect(new Set(numeros).size).toBe(numeros.length);
  });

  it("refuse deux cartes avec le même numéro (contrainte d'unicité)", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);

    await expect(
      client.query(
        `insert into cartes_cadeaux (numero, prestation_id, soin_nom, duree_minutes, prix_centimes,
           acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
         values ($1, $2, 'X', 60, 0, 'A', 'B', 'C', current_date, 'salon')`,
        [carte.numero, prestation],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("generer_numero_carte() tire un numéro libre au bon format", async () => {
    const { rows } = await client.query(`select generer_numero_carte() as numero`);
    expect(rows[0].numero).toMatch(FORMAT_NUMERO);
  });

  it("fige le nom « Prestation – Variante » et la durée de la Variante achetée", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie(), {
      nom: "Coiffage",
      variantes: [
        { nom: "Tresses", duree_minutes: 90, prix_centimes: 6000 },
        { nom: "Chignon", duree_minutes: 60, prix_centimes: 4000 },
      ],
    });
    const tresses = await premiereVariante(prestation);

    const carte = await enregistrerPayee(prestation, { varianteId: tresses, prix: 6000 });

    expect(carte).toMatchObject({
      variante_id: tresses,
      soin_nom: "Coiffage – Tresses",
      duree_minutes: 90,
      prix_centimes: 6000,
    });
  });

  it("garde le soin figé après modification puis désactivation de la Prestation", async () => {
    const categorie = await creerCategorie();
    const prestation = await enregistrerPrestation(categorie);
    const carte = await enregistrerPayee(prestation);

    await enregistrerPrestation(categorie, { id: prestation, nom: "Head spa renommé" });
    await client.query(
      `update prestations set duree_minutes = 30, prix_centimes = 1000, actif = false where id = $1`,
      [prestation],
    );

    const { rows } = await client.query(
      `select soin_nom, duree_minutes, prix_centimes from cartes_cadeaux where id = $1`,
      [carte.id],
    );
    expect(rows[0]).toEqual({ soin_nom: "Head spa", duree_minutes: 75, prix_centimes: 7500 });
  });

  it("enregistre quand même une carte payée pour un soin désactivé entre-temps", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    await client.query(`update prestations set actif = false, offrable = false where id = $1`, [prestation]);

    const carte = await enregistrerPayee(prestation);

    expect(carte.soin_nom).toBe("Head spa");
  });

  it("refuse une Variante qui n'appartient pas à la Prestation, ou une Prestation à variantes sans Variante", async () => {
    const categorie = await creerCategorie();
    const aVariantes = await enregistrerPrestation(categorie, {
      variantes: [
        { nom: "A", duree_minutes: 30, prix_centimes: 1000 },
        { nom: "B", duree_minutes: 60, prix_centimes: 2000 },
      ],
    });
    const simple = await enregistrerPrestation(categorie);
    const variante = await premiereVariante(aVariantes);

    await expect(echoue(() => enregistrerPayee(simple, { varianteId: variante }))).rejects.toThrow(
      "variante_invalide",
    );
    await expect(echoue(() => enregistrerPayee(aVariantes))).rejects.toThrow("variante_invalide");
    await expect(
      echoue(() => enregistrerPayee("00000000-0000-4000-8000-0000000000ff")),
    ).rejects.toThrow("prestation_introuvable");
  });

  it("calcule une fin de validité à la date d'achat (heure de Paris) + 6 mois", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    const carte = await enregistrerPayee(prestation);

    const { rows } = await client.query(
      `select $1::date = ((now() at time zone 'Europe/Paris')::date + interval '6 months')::date as ok,
              $1::date > (now() at time zone 'Europe/Paris')::date + 180 as plus_de_180_jours`,
      [carte.valable_jusqu_au],
    );
    expect(rows[0]).toEqual({ ok: true, plus_de_180_jours: true });
  });

  it("n'est appelable ni par le public (anon) ni par la praticienne, seulement par service_role", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    await expect(commeRole("anon", () => enregistrerPayee(prestation))).rejects.toMatchObject({
      code: "42501",
    });
    await expect(commeRole("authenticated", () => enregistrerPayee(prestation))).rejects.toMatchObject({
      code: "42501",
    });
    const carte = await commeRole("service_role", () => enregistrerPayee(prestation));
    expect(carte.origine).toBe("en_ligne");
  });
});

describe("creer_carte_salon() (vente au salon)", () => {
  async function vendre(prestationId: string, varianteId: string | null = null, email: string | null = null) {
    const { rows } = await client.query(
      `select * from creer_carte_salon($1, $2, 'Paul Leroy', $3, null, 'Léa Leroy', 'Paul')`,
      [prestationId, varianteId, email],
    );
    return rows[0];
  }

  it("crée une carte au tarif actuel du soin, origine salon, email facultatif", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    const carte = await commeRole("authenticated", () => vendre(prestation));

    expect(carte).toMatchObject({
      soin_nom: "Head spa",
      duree_minutes: 75,
      prix_centimes: 7500,
      acheteur_email: null,
      origine: "salon",
      stripe_checkout_session_id: null,
    });
    expect(carte.numero).toMatch(FORMAT_NUMERO);
  });

  it("prend le tarif de la Variante choisie", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie(), {
      nom: "Coiffage",
      variantes: [
        { nom: "Tresses", duree_minutes: 90, prix_centimes: 6000 },
        { nom: "Chignon", duree_minutes: 60, prix_centimes: 4000 },
      ],
    });
    const tresses = await premiereVariante(prestation);

    const carte = await commeRole("authenticated", () => vendre(prestation, tresses, "paul@test.fr"));

    expect(carte).toMatchObject({ soin_nom: "Coiffage – Tresses", prix_centimes: 6000, duree_minutes: 90 });
  });

  it("refuse un soin désactivé ou non offrable", async () => {
    const categorie = await creerCategorie();
    const nonOffrable = await enregistrerPrestation(categorie, { offrable: false });
    const inactive = await enregistrerPrestation(categorie);
    await client.query(`update prestations set actif = false where id = $1`, [inactive]);

    await expect(echoue(() => vendre(nonOffrable))).rejects.toThrow("prestation_non_offrable");
    await expect(echoue(() => vendre(inactive))).rejects.toThrow("prestation_non_offrable");
  });

  it("n'est pas appelable par le public (anon)", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    await expect(commeRole("anon", () => vendre(prestation))).rejects.toMatchObject({ code: "42501" });
  });
});

describe("vue cartes_cadeaux_etat : état calculé", () => {
  it("valide par défaut, sans Réservation liée", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);

    expect(await etat(carte.id)).toEqual({ etat: "valide", reservation_id: null });
  });

  it("utilisee quand une Réservation confirmée est liée", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    const reservation = await reserverAvecCarte(prestation, carte.id);

    expect(await etat(carte.id)).toEqual({ etat: "utilisee", reservation_id: reservation });
  });

  it("une Annulation remet la carte à valide", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    const reservation = await reserverAvecCarte(prestation, carte.id);

    await client.query(`update reservations set statut = 'annulee' where id = $1`, [reservation]);

    expect(await etat(carte.id)).toEqual({ etat: "valide", reservation_id: null });
  });

  it("un No-show consomme la carte (utilisee)", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    await reserverAvecCarte(prestation, carte.id, "09:00", "no_show");

    expect((await etat(carte.id)).etat).toBe("utilisee");
  });

  it("expiree une fois la date de fin de validité passée (heure de Paris)", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);

    await client.query(
      `update cartes_cadeaux set valable_jusqu_au = (now() at time zone 'Europe/Paris')::date where id = $1`,
      [carte.id],
    );
    expect((await etat(carte.id)).etat).toBe("valide"); // dernier jour : encore valable

    await client.query(
      `update cartes_cadeaux set valable_jusqu_au = (now() at time zone 'Europe/Paris')::date - 1 where id = $1`,
      [carte.id],
    );
    expect((await etat(carte.id)).etat).toBe("expiree");
  });

  it("remboursee prime sur tout le reste", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    // Remboursée d'abord : depuis 0008, une carte liée à une Réservation
    // active ne peut plus passer à remboursée. La Réservation est insérée en
    // direct (creer_reservation_depuis_carte la refuserait).
    await client.query(
      `update cartes_cadeaux set remboursee = true, valable_jusqu_au = current_date - 30 where id = $1`,
      [carte.id],
    );
    await reserverAvecCarte(prestation, carte.id);

    expect((await etat(carte.id)).etat).toBe("remboursee");
  });

  it("utilisee prime sur expiree", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    await reserverAvecCarte(prestation, carte.id);

    await client.query(`update cartes_cadeaux set valable_jusqu_au = current_date - 30 where id = $1`, [
      carte.id,
    ]);

    expect((await etat(carte.id)).etat).toBe("utilisee");
  });
});

describe("une seule Réservation active par carte", () => {
  it("refuse une seconde Réservation active, accepte après Annulation de la première", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    const premiere = await reserverAvecCarte(prestation, carte.id, "09:00");

    await expect(echoue(() => reserverAvecCarte(prestation, carte.id, "14:00"))).rejects.toMatchObject({
      code: "23505",
    });

    await client.query(`update reservations set statut = 'annulee' where id = $1`, [premiere]);
    await expect(reserverAvecCarte(prestation, carte.id, "14:00")).resolves.toBeDefined();
  });
});

describe("droits d'accès aux cartes", () => {
  it("le public (anon) ne lit ni la table ni la vue", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    await enregistrerPayee(prestation);

    await expect(
      commeRole("anon", () => client.query(`select * from cartes_cadeaux`)),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      commeRole("anon", () => client.query(`select * from cartes_cadeaux_etat`)),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("le public (anon) ne peut pas créer de carte directement", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    await expect(
      commeRole("anon", () =>
        client.query(
          `insert into cartes_cadeaux (prestation_id, soin_nom, duree_minutes, prix_centimes,
             acheteur_nom, beneficiaire_nom, offert_par, valable_jusqu_au, origine)
           values ($1, 'X', 60, 0, 'A', 'B', 'C', current_date, 'salon')`,
          [prestation],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("la praticienne (authenticated) lit la vue et peut prolonger une carte", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);

    const { rows } = await commeRole("authenticated", async () => {
      await client.query(
        `update cartes_cadeaux set valable_jusqu_au = valable_jusqu_au + 30 where id = $1`,
        [carte.id],
      );
      return client.query(`select etat from cartes_cadeaux_etat where id = $1`, [carte.id]);
    });

    expect(rows).toEqual([{ etat: "valide" }]);
  });

  it("une carte en ligne exige l'email de l'acheteur", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());

    await expect(
      client.query(
        `select * from enregistrer_carte_payee('cs_test_sans_email', $1, null, 7500, 'Marie', null,
           null, 'Julie', 'Marie')`,
        [prestation],
      ),
    ).rejects.toThrow("coordonnees_incompletes");
  });
});

describe("Offrable via enregistrer_prestation()", () => {
  async function offrable(id: string): Promise<boolean> {
    const { rows } = await client.query(`select offrable from prestations where id = $1`, [id]);
    return rows[0].offrable as boolean;
  }

  it("absent = offrable ; false le retire ; true le remet", async () => {
    const categorie = await creerCategorie();
    const id = await enregistrerPrestation(categorie);
    expect(await offrable(id)).toBe(true);

    await enregistrerPrestation(categorie, { id, offrable: false });
    expect(await offrable(id)).toBe(false);

    await enregistrerPrestation(categorie, { id, offrable: true });
    expect(await offrable(id)).toBe(true);
  });

  it("une nouvelle Prestation créée non offrable", async () => {
    const id = await enregistrerPrestation(await creerCategorie(), { offrable: false });
    expect(await offrable(id)).toBe(false);
  });
});

describe("versCarteCadeau() : ligne de la vue -> CarteCadeau", () => {
  it("mappe toutes les colonnes de la vue", async () => {
    const prestation = await enregistrerPrestation(await creerCategorie());
    const carte = await enregistrerPayee(prestation);
    const reservation = await reserverAvecCarte(prestation, carte.id);

    // Comme PostgREST : dates et horodatages en texte.
    const { rows } = await client.query(
      `select *, valable_jusqu_au::text as valable_jusqu_au, created_at::text as created_at
       from cartes_cadeaux_etat where id = $1`,
      [carte.id],
    );

    expect(versCarteCadeau(rows[0] as LigneCarteCadeau)).toEqual({
      id: carte.id,
      numero: carte.numero,
      prestationId: prestation,
      varianteId: null,
      soinNom: "Head spa",
      dureeMinutes: 75,
      prixCentimes: 7500,
      prixInitialCentimes: null,
      promotionId: null,
      promotionNom: null,
      promotionCode: null,
      acheteurNom: "Marie Dupont",
      acheteurEmail: "marie@test.fr",
      acheteurTelephone: "06 00 00 00 00",
      beneficiaireNom: "Julie Martin",
      offertPar: "Marie",
      valableJusquAu: rows[0].valable_jusqu_au,
      origine: "en_ligne",
      etat: "utilisee",
      reservationId: reservation,
      createdAt: rows[0].created_at,
      envoyeeLe: null,
    });
  });
});
