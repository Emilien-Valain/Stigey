// PDF d'une Carte cadeau (ADR-0011) : le modèle du salon en fond, les valeurs
// écrites à droite des libellés déjà imprimés. Fonction pure : ni base, ni réseau.
//
// Changer de modèle = remplacer `modele/fond.jpg` et ajuster `MISE_EN_PAGE`.
// Les fichiers de `modele/` sont lus au runtime : ils sont déclarés dans
// `outputFileTracingIncludes` (next.config.ts) pour les routes qui génèrent le PDF.

import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { CartePourPdf } from "./types";

const DOSSIER_MODELE = path.join(process.cwd(), "src/lib/carte-cadeau/modele");

type Couleur = { r: number; g: number; b: number };

type Champ = {
  x: number; // pt depuis le bord gauche
  y: number; // ligne de base, pt depuis le bas
  taille: number; // taille nominale, réduite si le texte dépasse largeurMax
  largeurMax: number;
};

// Coordonnées en points PDF (origine en bas à gauche), relevées sur le modèle
// provisoire « Bon cadeau carte cadeau.pdf » (432 × 288 pt, bandes blanches en
// haut et en bas). Les libellés du modèle commencent à x = 20,5 pt.
export const MISE_EN_PAGE = {
  page: { largeur: 432, hauteur: 288 },
  fond: "fond.jpg",
  police: "Gloock-Regular.ttf",
  couleur: { r: 0.957, g: 0.925, b: 0.871 } satisfies Couleur, // ivoire des libellés
  // Le texte ne doit pas atteindre la photo (x ≈ 336 pt).
  beneficiaire: { x: 54, y: 171, taille: 16, largeurMax: 270 },
  offertPar: { x: 77, y: 143, taille: 10.5, largeurMax: 247 },
  soin: { x: 52, y: 128.5, taille: 10.5, largeurMax: 272 },
  valableJusquAu: { x: 106, y: 117, taille: 10.5, largeurMax: 218 },
  numero: { x: 20.5, y: 104, taille: 7, largeurMax: 200 },
} as const satisfies {
  page: { largeur: number; hauteur: number };
  fond: string;
  police: string;
  couleur: Couleur;
  beneficiaire: Champ;
  offertPar: Champ;
  soin: Champ;
  valableJusquAu: Champ;
  numero: Champ;
};

const MOIS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

// "2027-06-06" -> « 6 juin 2027 ». Pas d'objet Date : aucun fuseau en jeu.
export function dateLongue(iso: string): string {
  const [annee, mois, jour] = iso.split("-").map(Number);
  return `${jour} ${MOIS[mois - 1]} ${annee}`;
}

// Taille qui fait tenir le texte dans largeurMax : on réduit, on ne coupe jamais.
export function tailleAjustee(police: PDFFont, texte: string, champ: Champ): number {
  const largeur = police.widthOfTextAtSize(texte, champ.taille);
  return largeur <= champ.largeurMax ? champ.taille : (champ.taille * champ.largeurMax) / largeur;
}

function ecrire(page: PDFPage, police: PDFFont, texte: string, champ: Champ) {
  const { r, g, b } = MISE_EN_PAGE.couleur;
  page.drawText(texte, {
    x: champ.x,
    y: champ.y,
    size: tailleAjustee(police, texte, champ),
    font: police,
    color: rgb(r, g, b),
  });
}

// Espaces multiples, retours à la ligne : une seule ligne propre.
const nettoyer = (texte: string) => texte.replace(/\s+/g, " ").trim();

export async function genererPdfCarte(carte: CartePourPdf): Promise<Uint8Array> {
  const [fond, octetsPolice] = await Promise.all([
    readFile(path.join(DOSSIER_MODELE, MISE_EN_PAGE.fond)),
    readFile(path.join(DOSSIER_MODELE, MISE_EN_PAGE.police)),
  ]);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Carte cadeau ${carte.numero}`);
  doc.setAuthor("STIGEY");
  doc.setCreator("STIGEY");
  doc.setProducer("STIGEY");

  const { largeur, hauteur } = MISE_EN_PAGE.page;
  const page = doc.addPage([largeur, hauteur]);
  const image = await doc.embedJpg(fond);
  page.drawImage(image, { x: 0, y: 0, width: largeur, height: hauteur });

  const police = await doc.embedFont(octetsPolice, { subset: true });
  ecrire(page, police, nettoyer(carte.beneficiaireNom), MISE_EN_PAGE.beneficiaire);
  ecrire(page, police, nettoyer(carte.offertPar), MISE_EN_PAGE.offertPar);
  ecrire(page, police, nettoyer(carte.soinNom), MISE_EN_PAGE.soin);
  ecrire(page, police, dateLongue(carte.valableJusquAu), MISE_EN_PAGE.valableJusquAu);
  ecrire(page, police, `N° ${carte.numero}`, MISE_EN_PAGE.numero);

  return doc.save();
}
