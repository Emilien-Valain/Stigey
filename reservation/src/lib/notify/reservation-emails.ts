import { construireIcs } from "@/lib/ics";
import { jourCourtLabel } from "@/lib/calendrier";
import { heureLabel } from "@/lib/format";
import { versTagsResend, type TagsEmail } from "@/lib/emails-non-delivres/regles";
import {
  getResendClient,
  adresseExpedition,
  praticienneEmail,
  praticienneNom,
  type ResultatEnvoi,
} from "./resend";

// Texte saisi par une cliente (nom, email, téléphone) inséré dans le HTML d'un
// email : échappé, sinon un « nom » en HTML glisserait un faux lien dans un
// email parti du domaine du salon.
export function echapper(texte: string): string {
  return texte
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const LIEU = "20 rue de la Préfecture, 49100 Angers";

// Charte graphique (voir src/app/globals.css) — dupliquée ici car les emails
// ne peuvent pas consommer les tokens Tailwind du site.
export const COFFEE = "#200a09";
export const IVORY = "#fff6e3";
export const BROWNRED = "#99262b";
export const COTTONROSE = "#f1bfc1";
export const CLAY = "#6b564b";
export const HAIRLINE = "#f1e4c9";

export type ReservationPourEmail = {
  id: string;
  jour: string;
  heureDebut: string;
  heureFin: string;
  nom: string;
  // Null : Réservation saisie par la praticienne sans email (ADR-0012). Aucun
  // email client ne part alors ; la praticienne prévient par téléphone.
  email: string | null;
  telephone?: string | null;
  icsSequence: number;
  prestationNom: string;
  // Réservation réglée par une Carte cadeau (ADR-0011) : la confirmation le
  // mentionne. Absent ou null = email inchangé.
  carteCadeauNumero?: string | null;
  // Réservation avec un Code promo (ADR-0016) : « 32 € (au lieu de 40 €,
  // code NOEL20) ». Absent = pas de ligne de prix.
  prixAvecCode?: string | null;
};

function lignePrixCode(r: ReservationPourEmail): string {
  return r.prixAvecCode ? `
      <p>Prix : <strong>${echapper(r.prixAvecCode)}</strong>.</p>` : "";
}

function uidPour(id: string): string {
  return `reservation-${id}@stigey.fr`;
}

function creneauLabel(jour: string, heure: string): string {
  return `${jourCourtLabel(jour)} · ${heureLabel(heure)}`;
}

// Habillage commun repris de l'identité du site (bandeau coffee + "Stigey"
// en italique, corps ivoire, accent brownred) : les emails Resend ne
// peuvent pas charger Tailwind/les polices Google, donc tout est dupliqué
// en styles inline avec des fontes de repli proches (Georgia ~ Bodoni Moda,
// Helvetica ~ Lato).
export function emailShell(bodyHtml: string): string {
  return `
    <div style="background:${IVORY};padding:32px 16px;font-family:Helvetica,Arial,sans-serif;">
      <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid ${HAIRLINE};">
        <div style="background:${COFFEE};padding:26px 32px;text-align:center;">
          <div style="font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:22px;letter-spacing:0.04em;color:${IVORY};">Stigey</div>
          <div style="margin-top:6px;font-size:10px;font-weight:700;letter-spacing:0.22em;text-transform:uppercase;color:${COTTONROSE};">Head spa &middot; Angers</div>
        </div>
        <div style="padding:32px;color:${COFFEE};font-size:15px;line-height:1.65;">
          ${bodyHtml}
        </div>
        <div style="padding:16px 32px 24px;font-size:11px;color:${CLAY};text-align:center;border-top:1px solid ${HAIRLINE};">
          Stigey &mdash; ${LIEU}
        </div>
      </div>
    </div>
  `;
}

function creneauBox(label: string, sousTexte?: string): string {
  return `
    <div style="margin:18px 0;padding:16px 18px;border-radius:14px;background:${IVORY};border:1px solid ${HAIRLINE};">
      <div style="font-weight:700;color:${BROWNRED};font-size:16px;">${label}</div>
      ${sousTexte ? `<div style="margin-top:2px;color:${CLAY};font-size:13px;">${sousTexte}</div>` : ""}
    </div>
  `;
}

// Best-effort partout : une Réservation reste valide en base même si
// l'email/l'invitation échoue à partir (clé Resend absente, domaine non
// vérifié, panne réseau...). Jamais remonté comme une erreur de réservation.
async function envoyer(params: {
  to: string | null;
  subject: string;
  html: string;
  ics?: { contenu: string; methode: "REQUEST" | "CANCEL" };
  // Emails clients seulement : retrouver l'email s'il est refusé (ADR-0015).
  tags?: TagsEmail;
}): Promise<ResultatEnvoi | "sans_email"> {
  if (!params.to) {
    console.info(`[email] pas d'adresse (client sans email) — email "${params.subject}" non envoyé.`);
    return "sans_email";
  }
  const client = getResendClient();
  if (!client) {
    console.info(`[email] Resend non configuré (RESEND_API_KEY absente) — email "${params.subject}" à ${params.to} non envoyé.`);
    return "non_configure";
  }

  try {
    const { error } = await client.emails.send({
      from: adresseExpedition(),
      to: params.to,
      subject: params.subject,
      html: params.html,
      tags: params.tags ? versTagsResend(params.tags) : undefined,
      attachments: params.ics
        ? [
            {
              filename: "invitation.ics",
              content: Buffer.from(params.ics.contenu, "utf-8"),
              // text/calendar + method (pas de charset/name en plus dans la
              // même valeur : ça déclenche une erreur "duplicate header"
              // côté Resend). C'est ce qui fait qu'un client mail détecte
              // une invitation calendrier, pas un fichier générique.
              contentType: `text/calendar; method=${params.ics.methode}`,
            },
          ]
        : undefined,
    });
    if (error) {
      console.error(`[email] échec d'envoi ("${params.subject}" à ${params.to}) :`, error);
      return "echec";
    }
    return "envoye";
  } catch (err) {
    console.error(`[email] échec d'envoi ("${params.subject}" à ${params.to}) :`, err);
    return "echec";
  }
}

// Invitation de la confirmation : jointe à l'email ET proposée en
// téléchargement sur la page « C'est réservé » (bouton « Ajouter à mon
// agenda »). Même UID : l'agenda ne crée qu'un seul évènement, que le Report
// et l'Annulation mettront à jour (ADR-0004).
export function icsConfirmation(r: ReservationPourEmail): string {
  return construireIcs({
    uid: uidPour(r.id),
    sequence: r.icsSequence,
    methode: "REQUEST",
    jour: r.jour,
    heureDebut: r.heureDebut,
    heureFin: r.heureFin,
    titre: `${r.prestationNom} — Stigey`,
    lieu: LIEU,
    praticienneNom: praticienneNom(),
    praticienneEmail: praticienneEmail(),
    clienteNom: r.nom,
    clienteEmail: r.email,
  });
}

export async function envoyerConfirmation(r: ReservationPourEmail) {
  const ics = icsConfirmation(r);

  return envoyer({
    tags: { type: "confirmation", reservation_id: r.id },
    to: r.email,
    subject: `C'est confirmé — ${creneauLabel(r.jour, r.heureDebut)}`,
    html: emailShell(`
      <p>Bonjour ${echapper(r.nom.split(" ")[0])},</p>
      <p>Votre rendez-vous <strong>${echapper(r.prestationNom)}</strong> est confirmé :</p>
      ${creneauBox(creneauLabel(r.jour, r.heureDebut), LIEU)}${r.carteCadeauNumero ? `
      <p>Réglé par carte cadeau n° <strong>${r.carteCadeauNumero}</strong>.</p>` : ""}${lignePrixCode(r)}
      <p>Vous trouverez une invitation calendrier en pièce jointe. Annulation libre jusqu'à 24 h avant.</p>
      <p>À très vite,<br>${praticienneNom()}</p>
    `),
    ics: { contenu: ics, methode: "REQUEST" },
  });
}

// Notification à la praticienne elle-même : jusqu'ici seule la cliente
// recevait un email (l'adresse praticienne n'était utilisée que comme
// ORGANIZER dans l'.ics, jamais comme destinataire réel) — elle n'était donc
// jamais prévenue d'une nouvelle réservation.
export async function envoyerNotificationPraticienne(r: ReservationPourEmail) {
  const ics = construireIcs({
    uid: uidPour(r.id),
    sequence: r.icsSequence,
    methode: "REQUEST",
    jour: r.jour,
    heureDebut: r.heureDebut,
    heureFin: r.heureFin,
    titre: `${r.prestationNom} — Stigey`,
    lieu: LIEU,
    praticienneNom: praticienneNom(),
    praticienneEmail: praticienneEmail(),
    clienteNom: r.nom,
    clienteEmail: r.email,
  });

  await envoyer({
    to: praticienneEmail(),
    subject: `Nouvelle réservation — ${creneauLabel(r.jour, r.heureDebut)}`,
    html: emailShell(`
      <p>Bonjour ${praticienneNom().split(" ")[0]},</p>
      <p>Une nouvelle réservation vient d'arriver :</p>
      ${creneauBox(creneauLabel(r.jour, r.heureDebut), echapper(r.prestationNom))}
      <p style="margin:0;">${echapper(r.nom)}<br>${r.email ? echapper(r.email) : "Sans email"}${r.telephone ? `<br>${echapper(r.telephone)}` : ""}</p>${r.carteCadeauNumero ? `
      <p>Réglé par carte cadeau n° <strong>${r.carteCadeauNumero}</strong>.</p>` : ""}${lignePrixCode(r)}
      <p>Invitation calendrier en pièce jointe.</p>
    `),
    ics: { contenu: ics, methode: "REQUEST" },
  });
}

export async function envoyerReport(r: ReservationPourEmail, ancienJour: string, ancienHeure: string) {
  const ics = construireIcs({
    uid: uidPour(r.id),
    sequence: r.icsSequence,
    methode: "REQUEST",
    jour: r.jour,
    heureDebut: r.heureDebut,
    heureFin: r.heureFin,
    titre: `${r.prestationNom} — Stigey`,
    lieu: LIEU,
    praticienneNom: praticienneNom(),
    praticienneEmail: praticienneEmail(),
    clienteNom: r.nom,
    clienteEmail: r.email,
  });

  return envoyer({
    tags: { type: "report", reservation_id: r.id },
    to: r.email,
    subject: `Votre rendez-vous a été reporté — ${creneauLabel(r.jour, r.heureDebut)}`,
    html: emailShell(`
      <p>Bonjour ${echapper(r.nom.split(" ")[0])},</p>
      <p>Votre rendez-vous <strong>${echapper(r.prestationNom)}</strong> a été reporté :</p>
      <p style="margin:0;color:${CLAY};text-decoration:line-through;">${creneauLabel(ancienJour, ancienHeure)}</p>
      ${creneauBox(creneauLabel(r.jour, r.heureDebut), LIEU)}
      <p>Votre agenda se met à jour automatiquement avec la pièce jointe ci-dessous.</p>
      <p>À très vite,<br>${praticienneNom()}</p>
    `),
    ics: { contenu: ics, methode: "REQUEST" },
  });
}

export async function envoyerAnnulation(r: ReservationPourEmail) {
  const ics = construireIcs({
    uid: uidPour(r.id),
    sequence: r.icsSequence,
    methode: "CANCEL",
    jour: r.jour,
    heureDebut: r.heureDebut,
    heureFin: r.heureFin,
    titre: `${r.prestationNom} — Stigey`,
    lieu: LIEU,
    praticienneNom: praticienneNom(),
    praticienneEmail: praticienneEmail(),
    clienteNom: r.nom,
    clienteEmail: r.email,
  });

  return envoyer({
    tags: { type: "annulation", reservation_id: r.id },
    to: r.email,
    subject: `Votre rendez-vous du ${creneauLabel(r.jour, r.heureDebut)} est annulé`,
    html: emailShell(`
      <p>Bonjour ${echapper(r.nom.split(" ")[0])},</p>
      <p>Votre rendez-vous <strong>${echapper(r.prestationNom)}</strong> du ${creneauLabel(r.jour, r.heureDebut)} a été annulé. Le créneau est libéré.</p>
      <p>Envie de reprendre rendez-vous ? Le site reste ouvert 24 h / 24.</p>
      <p>${praticienneNom()}</p>
    `),
    ics: { contenu: ics, methode: "CANCEL" },
  });
}

// Rappel anti-no-show (ADR-0002) : ~48 h avant, sans nouvelle pièce jointe
// (l'évènement est déjà dans l'agenda depuis la confirmation).
export async function envoyerRappel(r: ReservationPourEmail) {
  return envoyer({
    tags: { type: "rappel", reservation_id: r.id },
    to: r.email,
    subject: `Demain ou après-demain : ${r.prestationNom} chez Stigey`,
    html: emailShell(`
      <p>Bonjour ${echapper(r.nom.split(" ")[0])},</p>
      <p>Petit rappel : votre rendez-vous <strong>${echapper(r.prestationNom)}</strong> approche.</p>
      ${creneauBox(creneauLabel(r.jour, r.heureDebut), LIEU)}
      <p>Un empêchement ? Vous pouvez encore annuler ou reporter gratuitement jusqu'à 24 h avant le
      rendez-vous — écrivez-moi ou appelez au 06 65 13 95 69.</p>
      <p>À très vite,<br>${praticienneNom()}</p>
    `),
  });
}
