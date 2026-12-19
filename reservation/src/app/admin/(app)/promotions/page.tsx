import { createClient } from "@/lib/supabase/server";
import { getCategories, getPrestations } from "@/lib/data/prestations";
import { grouperParCategorie } from "@/lib/catalogue";
import { dateLongue } from "@/lib/carte-cadeau/pdf";
import { aujourdhuiAParis } from "@/lib/saisie-admin";
import { statutPromotion } from "@/lib/promotion/statut";
import type { StatutPromotion } from "@/lib/promotion/types";
import PromotionsClient, { type GroupeSoins, type PromotionItem } from "./PromotionsClient";

type Row = {
  id: string;
  nom: string;
  nom_public: boolean;
  pourcentage: number;
  debut: string;
  fin: string;
  code: string | null;
  plafond: number | null;
  une_fois_par_client: boolean;
  promotions_prestations: { prestation_id: string; prestations: { nom: string } | null }[];
  reservations: { count: number }[];
  cartes_cadeaux: { count: number }[];
};

// En cours d'abord (celles qui jouent sur les prix aujourd'hui), puis à venir,
// puis terminées ; à statut égal, la plus récente d'abord.
const RANG: Record<StatutPromotion, number> = { en_cours: 0, a_venir: 1, terminee: 2 };

export default async function PromotionsPage() {
  const supabase = await createClient();
  const [{ data, error }, categories, prestations] = await Promise.all([
    supabase
      .from("promotions")
      .select(
        "id, nom, nom_public, pourcentage, debut, fin, code, plafond, une_fois_par_client, promotions_prestations(prestation_id, prestations(nom)), reservations(count), cartes_cadeaux(count)",
      )
      .order("debut", { ascending: false }),
    getCategories(),
    getPrestations(),
  ]);
  if (error) throw error;
  const rows = data as unknown as Row[];

  // Utilisations d'un code (ADR-0016) : Réservations non annulées et Cartes
  // non remboursées, la règle du plafond. Peu de codes : un appel chacun.
  const utilisations = new Map<string, number>();
  await Promise.all(
    rows
      .filter((r) => r.code !== null)
      .map(async (r) => {
        const { data: n, error: e } = await supabase.rpc("utilisations_promotion", {
          p_promotion_id: r.id,
        });
        if (e) throw e;
        utilisations.set(r.id, n as number);
      }),
  );

  const aujourdhui = aujourdhuiAParis();
  const promotions: PromotionItem[] = rows
    .map((r) => ({
      id: r.id,
      nom: r.nom,
      nomPublic: r.nom_public,
      pourcentage: r.pourcentage,
      debut: r.debut,
      fin: r.fin,
      prestationIds: r.promotions_prestations.map((l) => l.prestation_id),
      code: r.code,
      plafond: r.plafond,
      uneFoisParClient: r.une_fois_par_client,
      utilisations: utilisations.get(r.id) ?? 0,
      soins: r.promotions_prestations.map((l) => l.prestations?.nom ?? "Soin supprimé"),
      periode:
        r.debut === r.fin
          ? `Le ${dateLongue(r.debut)}`
          : `Du ${dateLongue(r.debut)} au ${dateLongue(r.fin)}`,
      statut: statutPromotion(r, aujourdhui),
      nbReservations: r.reservations[0]?.count ?? 0,
      nbCartes: r.cartes_cadeaux[0]?.count ?? 0,
    }))
    .sort((a, b) => RANG[a.statut] - RANG[b.statut]);

  // Seules les Prestations actives sont proposées, dans l'ordre de la praticienne.
  const groupes: GroupeSoins[] = grouperParCategorie(categories, prestations, {
    masquerVides: true,
  }).map(({ categorie, prestations: soins }) => ({
    id: categorie.id,
    nom: categorie.nom,
    soins: soins.map((p) => ({ id: p.id, nom: p.nom })),
  }));

  return <PromotionsClient promotions={promotions} groupes={groupes} aujourdhui={aujourdhui} />;
}
