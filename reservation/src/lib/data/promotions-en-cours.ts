import { createClient } from "@/lib/supabase/server";

// Pourcentage de la Promotion en cours aujourd'hui (jour de Paris), par
// Prestation : les formulaires de l'admin affichent le prix du jour, celui que
// les RPC de création appliqueront (ADR-0013).
export async function getPourcentagesEnCours(): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("promotions_en_cours");
  if (error) throw error;
  const lignes = (data ?? []) as { prestation_id: string; pourcentage: number }[];
  return new Map(lignes.map((l) => [l.prestation_id, l.pourcentage]));
}
