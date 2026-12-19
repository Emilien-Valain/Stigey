"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { messagePromotion } from "@/lib/db-erreurs";
import { uuidValide } from "@/lib/validation";
import type { PromotionInput } from "@/lib/promotion/types";
import { NON_CONNECTEE, type ResultatAction } from "./resultat";

// Une promotion change le prix affiché partout où un soin apparaît (ADR-0013).
function revalider() {
  revalidatePath("/admin/promotions");
  revalidatePath("/");
  revalidatePath("/prestations");
  revalidatePath("/reservation");
  revalidatePath("/carte-cadeau");
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SOINS_MAX = 200;

// Forme seulement : les règles métier (nom, %, dates, au moins un soin) sont
// vérifiées par enregistrer_promotion, qui lève des erreurs traduites par
// messagePromotion.
function lirePromotion(input: unknown): PromotionInput | null {
  if (typeof input !== "object" || input === null) return null;
  const p = input as Record<string, unknown>;
  if (p.id !== undefined && !uuidValide(p.id)) return null;
  if (typeof p.nom !== "string" || typeof p.nomPublic !== "boolean") return null;
  if (typeof p.pourcentage !== "number" || !Number.isInteger(p.pourcentage)) return null;
  if (typeof p.debut !== "string" || typeof p.fin !== "string") return null;
  if (!Array.isArray(p.prestationIds) || p.prestationIds.length > SOINS_MAX) return null;
  if (!p.prestationIds.every(uuidValide)) return null;
  // Code promo (ADR-0016) : facultatif, absent = Promotion automatique.
  const code = p.code ?? null;
  const plafond = p.plafond ?? null;
  const uneFoisParClient = p.uneFoisParClient ?? true;
  if (code !== null && typeof code !== "string") return null;
  if (plafond !== null && (typeof plafond !== "number" || !Number.isInteger(plafond))) return null;
  if (typeof uneFoisParClient !== "boolean") return null;
  return {
    id: p.id,
    nom: p.nom,
    nomPublic: p.nomPublic,
    pourcentage: p.pourcentage,
    debut: p.debut,
    fin: p.fin,
    prestationIds: p.prestationIds,
    code: code === null ? null : code.trim() || null,
    plafond,
    uneFoisParClient,
  };
}

// `input` est `unknown` à dessein : l'action est appelable en POST direct.
export async function enregistrerPromotion(input: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;

  const p = lirePromotion(input);
  if (!p) return { error: "Promotion invalide." };
  if (!DATE_RE.test(p.debut) || !DATE_RE.test(p.fin)) {
    return { error: messagePromotion({ message: "promotion_dates_invalides" }) };
  }

  const { error } = await supabase.rpc("enregistrer_promotion", {
    p_donnees: {
      ...(p.id ? { id: p.id } : {}),
      nom: p.nom,
      nom_public: p.nomPublic,
      pourcentage: p.pourcentage,
      debut: p.debut,
      fin: p.fin,
      prestation_ids: p.prestationIds,
      code: p.code,
      plafond: p.plafond,
      une_fois_par_client: p.uneFoisParClient,
    },
  });
  if (error) return { error: messagePromotion(error) };
  revalider();
  return {};
}

// « Terminer maintenant » : la fin devient aujourd'hui (Paris), jour inclus.
export async function terminerPromotion(id: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return { error: "Promotion invalide." };

  const { error } = await supabase.rpc("terminer_promotion", { p_id: id });
  if (error) return { error: messagePromotion(error) };
  revalider();
  return {};
}

// Refusée en base (promotion_utilisee) dès qu'une Réservation ou une Carte
// cadeau y est liée : le prix figé garde son explication.
export async function supprimerPromotion(id: unknown): Promise<ResultatAction> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) return NON_CONNECTEE;
  if (!uuidValide(id)) return { error: "Promotion invalide." };

  const { data, error } = await supabase.from("promotions").delete().eq("id", id).select("id");
  if (error) return { error: messagePromotion(error) };
  if (!data || data.length === 0) return { error: messagePromotion({ message: "promotion_introuvable" }) };
  revalider();
  return {};
}
