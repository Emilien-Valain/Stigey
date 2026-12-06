// Aperçu visuel du PDF de Carte cadeau, pour régler MISE_EN_PAGE.
//   node scripts/apercu-carte.mjs [dossier-de-sortie]
// Écrit carte-normale.pdf et carte-longue.pdf (et leurs PNG si pdftoppm est
// installé). À lancer depuis reservation/ : le modèle est lu depuis process.cwd().

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { genererPdfCarte } from "../src/lib/carte-cadeau/pdf.ts";

const sortie = path.resolve(process.argv[2] ?? path.join(tmpdir(), "apercu-carte"));
mkdirSync(sortie, { recursive: true });

const exemples = {
  "carte-normale": {
    numero: "STG-7K4P",
    beneficiaireNom: "Camille Durand",
    offertPar: "Papa et Maman",
    soinNom: "Rituel Head Spa – 1 h 30",
    valableJusquAu: "2027-06-06",
  },
  "carte-longue": {
    numero: "STG-WXYZ",
    beneficiaireNom: "Marie-Christine de La Rochefoucauld-Montmorency",
    offertPar: "Toute l'équipe du service comptabilité et ses amis du vendredi",
    soinNom: "Rituel Head Spa Signature – Massage crânien, soin profond et brushing (2 h 30)",
    valableJusquAu: "2027-12-31",
  },
};

for (const [nom, carte] of Object.entries(exemples)) {
  const fichier = path.join(sortie, `${nom}.pdf`);
  writeFileSync(fichier, await genererPdfCarte(carte));
  try {
    execFileSync("pdftoppm", ["-png", "-r", "200", "-singlefile", fichier, fichier.replace(/\.pdf$/, "")]);
  } catch {
    // pdftoppm absent : le PDF suffit.
  }
  console.log(fichier);
}
