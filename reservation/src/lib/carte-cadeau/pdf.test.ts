// @vitest-environment node

import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
} from "pdf-lib";
import { describe, expect, it } from "vitest";
import { dateLongue, genererPdfCarte } from "./pdf";
import type { CartePourPdf } from "./types";

const CARTE: CartePourPdf = {
  numero: "STG-7K4P",
  beneficiaireNom: "Camille Durand",
  offertPar: "Papa et Maman",
  soinNom: "Rituel Head Spa – 1 h 30",
  valableJusquAu: "2027-06-06",
};

const texteDe = (stream: PDFRawStream) => new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());

// Extraction de texte minimale : la police embarquée encode chaque glyphe en hex
// (`<0012003A> Tj`), que la table ToUnicode de la police ramène en Unicode.
async function extraireTexte(octets: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(octets);
  const ctx = doc.context;

  const unicode = new Map<string, string>();
  for (const [, objet] of ctx.enumerateIndirectObjects()) {
    if (!(objet instanceof PDFDict) || objet.get(PDFName.of("Subtype")) !== PDFName.of("Type0")) continue;
    const ref = objet.get(PDFName.of("ToUnicode"));
    const cmap = texteDe(ctx.lookup(ref as PDFRef) as PDFRawStream);
    for (const [, glyphe, cible] of cmap.matchAll(/<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]+)>/g)) {
      const points = cible.match(/.{4}/g)!.map((h) => parseInt(h, 16));
      unicode.set(glyphe.toUpperCase(), String.fromCharCode(...points));
    }
  }

  const contenu = doc.getPage(0).node.Contents()!;
  const flux = contenu instanceof PDFArray
    ? Array.from({ length: contenu.size() }, (_, i) => contenu.lookup(i, PDFRawStream))
    : [contenu as PDFRawStream];
  return flux.flatMap((s) =>
    [...texteDe(s).matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(([, hex]) =>
      hex
        .match(/.{4}/g)!
        .map((g) => unicode.get(g.toUpperCase()) ?? "?")
        .join(""),
    ),
  );
}

describe("genererPdfCarte", () => {
  it("produit une page de 432 × 288 pt avec les valeurs de la carte", async () => {
    const octets = await genererPdfCarte(CARTE);

    const doc = await PDFDocument.load(octets);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 432, height: 288 });

    expect(await extraireTexte(octets)).toEqual([
      "Camille Durand",
      "Papa et Maman",
      "Rituel Head Spa – 1 h 30",
      "6 juin 2027",
      "N° STG-7K4P",
    ]);
  });

  it("accepte des textes très longs et les met sur une seule ligne", async () => {
    const octets = await genererPdfCarte({
      ...CARTE,
      beneficiaireNom: "Marie-Christine de La Rochefoucauld-Montmorency ".repeat(4),
      offertPar: "Toute l'équipe\ndu service comptabilité",
    });
    const textes = await extraireTexte(octets);
    expect(textes[0]).toBe(
      Array(4).fill("Marie-Christine de La Rochefoucauld-Montmorency").join(" "),
    );
    expect(textes[1]).toBe("Toute l'équipe du service comptabilité");
  });
});

describe("dateLongue", () => {
  it("écrit la date en toutes lettres, sans décalage de fuseau", () => {
    expect(dateLongue("2027-06-06")).toBe("6 juin 2027");
    expect(dateLongue("2027-01-01")).toBe("1 janvier 2027");
    expect(dateLongue("2027-12-31")).toBe("31 décembre 2027");
  });
});
