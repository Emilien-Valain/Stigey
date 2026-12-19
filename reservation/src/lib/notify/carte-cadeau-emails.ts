import type { CarteCadeau } from "@/lib/carte-cadeau/types";
import type { CommandeCarte } from "@/lib/data/commandes-cartes";
import { dureeLabel, prixLabel } from "@/lib/format";
import { prixFigeLabel } from "@/lib/promotion/libelle";
import { versTagsResend, type TagsEmail } from "@/lib/emails-non-delivres/regles";
import {
  getResendClient,
  adresseExpedition,
  praticienneEmail,
  praticienneNom,
  type ResultatEnvoi,
} from "./resend";
import { urlSite } from "@/lib/url-site";
import { BROWNRED, CLAY, HAIRLINE, IVORY, echapper, emailShell } from "./reservation-emails";

// Emails de la Carte cadeau (ADR-0011) : la carte à l'acheteur (PDF joint) et
// la notification de vente à la praticienne. Même politique que les emails de
// Réservation : best-effort, erreurs loggées, jamais remontées. La carte reste
// valide en base même si l'email ne part pas (rattrapage depuis l'admin).

const TELEPHONE_SALON = "06 65 13 95 69";

const MOIS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

// "2027-06-06" -> "6 juin 2027"
function dateLongue(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MOIS[m - 1]} ${y}`;
}

// Les noms viennent d'un formulaire public : on les échappe avant de les
// injecter dans le HTML.
export { echapper };

export function nomPieceJointe(numero: string): string {
  return `carte-cadeau-${numero}.pdf`;
}

function recapitulatif(carte: CarteCadeau): string {
  const ligne = (libelle: string, valeur: string) => `
    <tr>
      <td style="padding:4px 12px 4px 0;color:${CLAY};font-size:13px;white-space:nowrap;vertical-align:top;">${libelle}</td>
      <td style="padding:4px 0;font-size:14px;">${valeur}</td>
    </tr>`;
  return `
    <div style="margin:18px 0;padding:16px 18px;border-radius:14px;background:${IVORY};border:1px solid ${HAIRLINE};">
      <div style="font-weight:700;color:${BROWNRED};font-size:16px;">Carte n° ${echapper(carte.numero)}</div>
      <table style="margin-top:8px;border-collapse:collapse;">
        ${ligne("Soin", `${echapper(carte.soinNom)} (${dureeLabel(carte.dureeMinutes)})`)}
        ${ligne("Pour", echapper(carte.beneficiaireNom))}
        ${ligne("Offert par", echapper(carte.offertPar))}
        ${ligne("Valable jusqu'au", dateLongue(carte.valableJusquAu))}
      </table>
    </div>
  `;
}

export type { ResultatEnvoi };

async function envoyer(params: {
  to: string;
  subject: string;
  html: string;
  pdf?: { nom: string; contenu: Uint8Array };
  // Emails clients seulement : retrouver l'email s'il est refusé (ADR-0015).
  tags?: TagsEmail;
}): Promise<ResultatEnvoi> {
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
      attachments: params.pdf
        ? [
            {
              filename: params.pdf.nom,
              content: Buffer.from(params.pdf.contenu),
              contentType: "application/pdf",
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

// À l'acheteur, avec le PDF à remettre au bénéficiaire. Sans email (vente au
// salon sans adresse saisie) : rien à envoyer.
export async function envoyerCarteCadeau(
  carte: CarteCadeau,
  pdf: Uint8Array,
): Promise<ResultatEnvoi | "sans_email"> {
  if (!carte.acheteurEmail) return "sans_email";

  const prenom = carte.acheteurNom.trim().split(" ")[0];
  const cgv = `${urlSite()}/cgv-cartes-cadeaux`;

  return envoyer({
    tags: { type: "carte_cadeau", carte_id: carte.id },
    to: carte.acheteurEmail,
    subject: `Votre carte cadeau Stigey — ${carte.soinNom}`,
    html: emailShell(`
      <p>Bonjour ${echapper(prenom)},</p>
      <p>Merci pour votre achat ! Votre carte cadeau est en pièce jointe, prête à être imprimée ou transmise.</p>
      ${recapitulatif(carte)}
      <p>Pour profiter de son soin, ${echapper(carte.beneficiaireNom)} prend rendez-vous <strong>par téléphone au salon</strong>, au ${TELEPHONE_SALON}, en indiquant le numéro de la carte. Le rendez-vous doit avoir lieu au plus tard le ${dateLongue(carte.valableJusquAu)}.</p>
      <p style="color:${CLAY};font-size:13px;">Vous disposez d'un délai de rétractation de 14 jours à compter de l'achat, tant que la carte n'a pas été utilisée. Voir les <a href="${cgv}" style="color:${BROWNRED};">conditions générales de vente des cartes cadeaux</a>.</p>
      <p>À très vite,<br>${praticienneNom()}</p>
    `),
    pdf: { nom: nomPieceJointe(carte.numero), contenu: pdf },
  });
}

// À la praticienne, à chaque vente.
export async function envoyerNotificationCarteVendue(carte: CarteCadeau): Promise<void> {
  const acheteur = [carte.acheteurNom, carte.acheteurEmail, carte.acheteurTelephone]
    .filter((v): v is string => Boolean(v))
    .map(echapper)
    .join("<br>");

  await envoyer({
    to: praticienneEmail(),
    subject: `Nouvelle carte cadeau vendue — ${carte.numero}`,
    html: emailShell(`
      <p>Bonjour ${praticienneNom().split(" ")[0]},</p>
      <p>Une nouvelle carte cadeau vient d'être vendue (${echapper(
        carte.promotionCode
          ? prixFigeLabel(carte.prixCentimes, carte.prixInitialCentimes, null, carte.promotionCode)
          : prixLabel(carte.prixCentimes),
      )}) :</p>
      ${recapitulatif(carte)}
      <p style="margin:0;color:${CLAY};font-size:13px;">Acheteur</p>
      <p style="margin:0;">${acheteur}</p>
    `),
  });
}

// Lien de paiement d'une carte commandée au salon (ADR-0015) : récapitulatif
// et bouton « Payer en ligne ». La carte (PDF) part seulement après le paiement.
export async function envoyerLienPaiement(
  commande: Pick<
    CommandeCarte,
    "id" | "acheteurNom" | "acheteurEmail" | "soinNom" | "dureeMinutes" | "prixCentimes" | "beneficiaireNom" | "offertPar" | "expireLe"
  >,
  lien: string,
): Promise<ResultatEnvoi> {
  const prenom = commande.acheteurNom.trim().split(" ")[0];
  const expire = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(commande.expireLe));
  const ligne = (libelle: string, valeur: string) => `
    <tr>
      <td style="padding:4px 12px 4px 0;color:${CLAY};font-size:13px;white-space:nowrap;vertical-align:top;">${libelle}</td>
      <td style="padding:4px 0;font-size:14px;">${valeur}</td>
    </tr>`;

  return envoyer({
    tags: { type: "lien_paiement", commande_id: commande.id },
    to: commande.acheteurEmail,
    subject: `Votre carte cadeau Stigey — paiement en ligne`,
    html: emailShell(`
      <p>Bonjour ${echapper(prenom)},</p>
      <p>Voici le lien pour régler la carte cadeau commandée au salon :</p>
      <div style="margin:18px 0;padding:16px 18px;border-radius:14px;background:${IVORY};border:1px solid ${HAIRLINE};">
        <div style="font-weight:700;color:${BROWNRED};font-size:16px;">${prixLabel(commande.prixCentimes)}</div>
        <table style="margin-top:8px;border-collapse:collapse;">
          ${ligne("Soin", `${echapper(commande.soinNom)} (${dureeLabel(commande.dureeMinutes)})`)}
          ${ligne("Pour", echapper(commande.beneficiaireNom))}
          ${ligne("Offert par", echapper(commande.offertPar))}
        </table>
      </div>
      <p style="text-align:center;margin:26px 0;">
        <a href="${lien}" style="display:inline-block;background:${BROWNRED};color:${IVORY};text-decoration:none;font-weight:700;padding:14px 28px;border-radius:999px;">Payer en ligne</a>
      </p>
      <p>Dès le paiement reçu, la carte vous arrive par email en PDF, prête à imprimer ou à transmettre. Ce lien est valable jusqu'au ${expire}.</p>
      <p style="color:${CLAY};font-size:13px;">Vous n'avez pas commandé de carte cadeau ? Ignorez simplement cet email.</p>
      <p>À très vite,<br>${praticienneNom()}</p>
    `),
  });
}
