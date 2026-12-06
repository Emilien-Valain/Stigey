import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { estPraticienneConnectee } from "@/lib/supabase/praticienne";
import { getCarteCadeau } from "@/lib/data/cartes-cadeaux";
import { genererPdfCarte } from "@/lib/carte-cadeau/pdf";
import { nomPieceJointe } from "@/lib/notify/carte-cadeau-emails";
import { uuidValide } from "@/lib/validation";

// PDF d'une Carte cadeau pour la praticienne : généré à la demande depuis la
// carte en base (jamais stocké), donc toujours à jour après une prolongation.
// Le proxy protège déjà /admin/* ; la session est revérifiée ici.
export async function GET(_request: NextRequest, ctx: RouteContext<"/admin/cartes-cadeaux/[id]/pdf">) {
  const supabase = await createClient();
  if (!(await estPraticienneConnectee(supabase))) {
    return new Response("Non autorisé", { status: 401 });
  }

  const { id } = await ctx.params;
  const carte = uuidValide(id) ? await getCarteCadeau(id, supabase) : undefined;
  if (!carte) return new Response("Carte introuvable", { status: 404 });

  const pdf = await genererPdfCarte(carte);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomPieceJointe(carte.numero)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
