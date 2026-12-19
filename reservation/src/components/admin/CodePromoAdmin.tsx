"use client";

import { useState } from "react";
import { verifierCodePromoAdmin } from "@/lib/actions/codes-promo";
import { prixLabel } from "@/lib/format";
import { refusContournable, type VerificationCode } from "@/lib/promotion/code";

export type CodeAdmin = { code: string; forcer: boolean };

// Code promo dans un formulaire de l'admin (ADR-0016) : la praticienne le
// vérifie, voit le prix réduit, ou la raison du refus avec « Appliquer quand
// même » (sauf code inconnu). Le parent reçoit le code à envoyer à la
// création, qui revérifie tout. Remonter le composant (key) quand le soin
// change : un code vérifié ne vaut que pour ce soin.
export default function CodePromoAdmin({
  prestationId,
  varianteId,
  email,
  telephone,
  onChange,
  classeChamp,
}: {
  prestationId: string;
  varianteId: string | null;
  email: string;
  telephone: string;
  onChange: (code: CodeAdmin | null) => void;
  classeChamp: string;
}) {
  const [code, setCode] = useState("");
  const [resultat, setResultat] = useState<VerificationCode | null>(null);
  const [forcer, setForcer] = useState(false);
  const [enCours, setEnCours] = useState(false);

  async function verifier(avecForcer: boolean) {
    if (!prestationId || !code.trim()) return;
    setEnCours(true);
    const r = await verifierCodePromoAdmin(
      { prestationId, varianteId, code, email: email.trim() || undefined, telephone: telephone.trim() || undefined },
      avecForcer,
    );
    setEnCours(false);
    setResultat(r);
    setForcer(avecForcer && r.ok);
    onChange(r.ok ? { code: r.code, forcer: avecForcer } : null);
  }

  function retirer() {
    setCode("");
    setResultat(null);
    setForcer(false);
    onChange(null);
  }

  if (resultat?.ok) {
    return (
      <div className="rounded-[10px] bg-sunflower/30 px-3.5 py-2.5 text-[13px] text-coffee">
        <b>Code {resultat.code}</b> : {prixLabel(resultat.prixCentimes)} (au lieu de{" "}
        {prixLabel(resultat.prixInitialCentimes)}, -{resultat.pourcentage} %)
        {forcer && <span className="text-clay"> · appliqué quand même</span>}{" "}
        <button
          type="button"
          onClick={retirer}
          className="ml-1 text-[10px] font-bold tracking-[0.14em] text-brownred uppercase"
        >
          Retirer
        </button>
      </div>
    );
  }

  return (
    <div>
      <label className="block">
        <span className="mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
          Code promo (facultatif)
        </span>
        <div className="flex gap-2">
          <input
            value={code}
            maxLength={30}
            disabled={!prestationId}
            placeholder={prestationId ? "NOEL20" : "Choisissez d'abord le soin"}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase().replace(/\s/g, ""));
              setResultat(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void verifier(false);
              }
            }}
            className={`${classeChamp} uppercase`}
          />
          <button
            type="button"
            disabled={!prestationId || !code.trim() || enCours}
            onClick={() => void verifier(false)}
            className="shrink-0 rounded-full bg-coffee/[0.07] px-4 text-[10px] font-bold tracking-[0.14em] text-coffee uppercase disabled:opacity-50"
          >
            {enCours ? "…" : "Vérifier"}
          </button>
        </div>
      </label>
      {resultat && !resultat.ok && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span role="status" className="text-[12.5px] text-brownred">
            {resultat.message}
          </span>
          {refusContournable(resultat.refus) && (
            <button
              type="button"
              disabled={enCours}
              onClick={() => void verifier(true)}
              className="text-[10px] font-bold tracking-[0.14em] text-coffee uppercase underline underline-offset-2"
            >
              Appliquer quand même
            </button>
          )}
        </div>
      )}
    </div>
  );
}
