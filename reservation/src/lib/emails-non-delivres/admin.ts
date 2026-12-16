import type { AlerteEmailUI } from "@/components/admin/EmailNonDelivre";
import type { EmailNonDelivre } from "@/lib/data/emails-non-delivres";
import { LIBELLES } from "./regles";

const DATE = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

// Un email non délivré tel que le bandeau de l'admin l'affiche.
export function versAlerteUI(e: EmailNonDelivre): AlerteEmailUI {
  return {
    id: e.id,
    email: LIBELLES[e.type].email,
    renvoi: LIBELLES[e.type].renvoi,
    adresse: e.adresse,
    raison: e.raison ?? "",
    temporaire: e.temporaire,
    survenuLe: DATE.format(new Date(e.survenuLe)),
  };
}
