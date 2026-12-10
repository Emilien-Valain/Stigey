import type { NextRequest } from "next/server";
import { genererPdfCarte } from "@/lib/carte-cadeau/pdf";
import { carteDeLaSession } from "@/lib/carte-cadeau/carte-de-la-session";
import { nomPieceJointe } from "@/lib/notify/carte-cadeau-emails";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";

// PDF de la Carte cadeau pour l'acheteur, depuis la page merci :
// /carte-cadeau/merci/pdf?session_id=cs_... (voir carteDeLaSession).
export async function GET(request: NextRequest) {
  if (!venteEnLigneOuverte()) return new Response("Introuvable", { status: 404 });

  const etat = await carteDeLaSession(request.nextUrl.searchParams.get("session_id"));
  if (etat.statut !== "prete") {
    return new Response("Carte indisponible", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const pdf = await genererPdfCarte(etat.carte);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomPieceJointe(etat.carte.numero)}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
