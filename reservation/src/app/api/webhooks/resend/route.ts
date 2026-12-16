import { createServiceClient } from "@/lib/supabase/service";
import { traiterRebond } from "@/lib/emails-non-delivres/traitement";
import { lireRebond, signatureResendValide } from "@/lib/emails-non-delivres/webhook";

// Webhook Resend (évènement `email.bounced`, ADR-0015) : un email refusé par
// la messagerie d'un client prévient la praticienne. Signé par Svix
// (RESEND_WEBHOOK_SECRET, « whsec_… »). Le compte Resend est partagé avec un
// autre site : les refus d'emails partis d'un autre domaine sont ignorés.

function reponse(statut: number, message: string) {
  return Response.json({ message }, { status: statut });
}

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return reponse(503, "webhook non configuré");

  // La signature porte sur le corps brut : surtout ne pas le parser avant.
  const corps = await request.text();
  const valide = signatureResendValide(
    secret,
    {
      id: request.headers.get("svix-id"),
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature"),
    },
    corps,
  );
  if (!valide) return reponse(401, "signature invalide");

  let payload: unknown;
  try {
    payload = JSON.parse(corps);
  } catch {
    return reponse(400, "corps invalide");
  }

  const rebond = lireRebond(payload);
  if (!rebond) return reponse(200, "ignoré");

  try {
    return reponse(200, await traiterRebond(rebond, createServiceClient()));
  } catch (erreur) {
    // 500 : Resend relivre l'évènement.
    console.error("[resend] email non délivré non traité", erreur);
    return reponse(500, "erreur de traitement");
  }
}
