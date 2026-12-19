"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createPublicClient } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { uuidValide } from "@/lib/validation";
import {
  codeBienForme,
  messageRefusCode,
  verificationDepuis,
  type PrixAvecCode,
  type VerificationCode,
} from "@/lib/promotion/code";

// Vérifie un Code promo pour un soin (ADR-0016) avant la création : le prix
// affiché est celui que la création figera (même fonction prix_avec_code), mais
// la création revérifie tout, sous verrou.

export type DemandeCode = {
  prestationId: string;
  varianteId?: string | null;
  code: string;
  email?: string;
  telephone?: string;
};

// Tarif du soin lu en base (jamais envoyé par le client).
async function tarif(
  supabase: SupabaseClient,
  prestationId: string,
  varianteId: string | null,
): Promise<{ nom: string; prixCentimes: number } | null> {
  const { data: prestation } = await supabase
    .from("prestations")
    .select("nom, prix_centimes")
    .eq("id", prestationId)
    .eq("actif", true)
    .maybeSingle();
  if (!prestation) return null;
  if (varianteId) {
    const { data: variante } = await supabase
      .from("variantes_prestations")
      .select("prix_centimes")
      .eq("id", varianteId)
      .eq("prestation_id", prestationId)
      .eq("actif", true)
      .maybeSingle();
    return variante ? { nom: prestation.nom, prixCentimes: variante.prix_centimes } : null;
  }
  return prestation.prix_centimes === null ? null : { nom: prestation.nom, prixCentimes: prestation.prix_centimes };
}

async function verifier(
  supabase: SupabaseClient,
  demande: unknown,
  forcer: boolean,
): Promise<VerificationCode> {
  if (typeof demande !== "object" || demande === null) return refusForme();
  const d = demande as Record<string, unknown>;
  const varianteId = d.varianteId ?? null;
  if (!uuidValide(d.prestationId) || (varianteId !== null && !uuidValide(varianteId))) return refusForme();
  if (typeof d.code !== "string" || !codeBienForme(d.code)) {
    return { ok: false, refus: "code_inconnu", message: messageRefusCode("code_inconnu") };
  }
  const email = typeof d.email === "string" ? d.email : null;
  const telephone = typeof d.telephone === "string" ? d.telephone : null;

  const soin = await tarif(supabase, d.prestationId as string, varianteId as string | null);
  if (!soin) return refusForme();

  const { data, error } = await supabase
    .rpc("prix_avec_code", {
      p_prix_centimes: soin.prixCentimes,
      p_prestation_id: d.prestationId,
      p_code: d.code,
      p_email: email,
      p_telephone: telephone,
      p_forcer: forcer,
    })
    .single<PrixAvecCode>();
  if (error) {
    console.error("[code promo] prix_avec_code", error);
    return { ok: false, refus: null, message: "Le code n'a pas pu être vérifié. Réessayez dans un instant." };
  }
  return verificationDepuis(data, soin.nom);
}

function refusForme(): VerificationCode {
  return { ok: false, refus: null, message: "Ce soin n'est plus disponible : rechargez la page." };
}

// Site (tunnel de réservation, Carte cadeau en ligne).
export async function verifierCodePromo(demande: unknown): Promise<VerificationCode> {
  return verifier(createPublicClient(), demande, false);
}

// Admin : même vérification ; `forcer` = « Appliquer quand même ».
export async function verifierCodePromoAdmin(demande: unknown, forcer: unknown): Promise<VerificationCode> {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) {
    return { ok: false, refus: null, message: "Session expirée : reconnectez-vous." };
  }
  return verifier(supabase, demande, forcer === true);
}
