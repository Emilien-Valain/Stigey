import { LIBELLES, type TypeEmail } from "@/lib/emails-non-delivres/regles";
import { jourCourtLabel } from "@/lib/calendrier";
import { heureLabel } from "@/lib/format";
import { urlSite } from "@/lib/url-site";
import { echapper } from "./carte-cadeau-emails";
import { CLAY, emailShell } from "./reservation-emails";
import { adresseExpedition, getResendClient, praticienneEmail, praticienneNom } from "./resend";

// Alerte à la praticienne : un email client a été refusé par sa messagerie
// (ADR-0015). Elle prévient le client autrement (téléphone), puis renvoie
// l'email depuis l'admin. Best-effort, comme les autres emails.

export type AlerteEmailNonDelivre = {
  // null : email non reconnu (sans tags), on ne sait pas à quoi il se rapporte.
  type: TypeEmail | null;
  adresse: string;
  sujet: string;
  raison: string;
  temporaire: boolean;
  client?: { nom: string; telephone: string | null };
  // « Rendez-vous du mar. 12 mars · 10 h 00 — Diagnostic » ou « Carte STG-7K4P — Diagnostic ».
  contexte?:
    | { genre: "reservation"; jour: string; heure: string; soin: string }
    | { genre: "carte"; numero: string; soin: string }
    | { genre: "commande"; soin: string };
};

export async function envoyerAlerteEmailNonDelivre(a: AlerteEmailNonDelivre): Promise<void> {
  const client = getResendClient();
  if (!client) {
    console.info(`[email] Resend non configuré — alerte d'email non délivré à ${a.adresse} non envoyée.`);
    return;
  }

  const qui = a.client
    ? `${echapper(a.client.nom)} (${echapper(a.adresse)})`
    : echapper(a.adresse);
  const quoi = a.type ? LIBELLES[a.type].email : "L'email";
  const sujet = a.sujet ? ` « ${echapper(a.sujet)} »` : "";
  const contexte =
    a.contexte?.genre === "reservation"
      ? `<p>Rendez-vous du ${jourCourtLabel(a.contexte.jour)} · ${heureLabel(a.contexte.heure)} — ${echapper(a.contexte.soin)}.</p>`
      : a.contexte?.genre === "carte"
        ? `<p>Carte cadeau ${echapper(a.contexte.numero)} — ${echapper(a.contexte.soin)}.</p>`
        : a.contexte?.genre === "commande"
          ? `<p>Carte cadeau en attente de paiement — ${echapper(a.contexte.soin)}.</p>`
          : "";
  const cause = a.temporaire
    ? "Sa messagerie a bloqué l'email (filtre anti-spam ou boîte pleine) : l'adresse est sans doute valide."
    : "L'adresse semble ne pas exister : demandez-lui la bonne adresse.";
  const telephone = a.client?.telephone
    ? ` au <a href="tel:${echapper(a.client.telephone.replace(/[^\d+]/g, ""))}">${echapper(a.client.telephone)}</a>`
    : "";
  const page = a.contexte?.genre === "reservation" ? "reservations" : "cartes-cadeaux";
  const suite = a.type
    ? `<p>Vous pourrez ensuite renvoyer ${LIBELLES[a.type].renvoi} depuis <a href="${urlSite()}/admin/${page}">l'admin</a> (bandeau rouge), en corrigeant l'adresse si besoin.</p>`
    : "";

  try {
    const { error } = await client.emails.send({
      from: adresseExpedition(),
      to: praticienneEmail(),
      subject: `Email non délivré à ${a.client?.nom ?? a.adresse}`,
      html: emailShell(`
        <p>Bonjour ${praticienneNom().split(" ")[0]},</p>
        <p>${quoi}${sujet} envoyé à ${qui} n'est pas arrivé. ${cause}</p>
        ${contexte}
        <p><strong>Prévenez ${a.client ? "le client" : "le destinataire"} directement</strong>${telephone}.</p>
        ${suite}
        ${a.raison ? `<p style="color:${CLAY};font-size:13px;">Réponse du serveur : <code>${echapper(a.raison)}</code></p>` : ""}
      `),
    });
    if (error) console.error(`[email] alerte d'email non délivré non envoyée :`, error);
  } catch (err) {
    console.error(`[email] alerte d'email non délivré non envoyée :`, err);
  }
}
