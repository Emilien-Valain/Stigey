"use client";

import { useState } from "react";

// Saisie discrète d'un Code promo (ADR-0016) : un lien « J'ai un code promo »
// qui déplie le champ. Une fois le code accepté : « Code NOEL20 : -20 % » et
// « Retirer ». La vérification est faite par le parent (onAppliquer).
export default function ChampCodePromo({
  code,
  onCode,
  applique,
  message,
  enCours,
  onAppliquer,
  onRetirer,
  className = "",
}: {
  code: string;
  onCode: (code: string) => void;
  applique: { code: string; pourcentage: number } | null;
  message: string | null;
  enCours: boolean;
  onAppliquer: () => void;
  onRetirer: () => void;
  className?: string;
}) {
  const [ouvert, setOuvert] = useState(code.trim() !== "");

  if (applique) {
    return (
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] ${className}`}>
        <span className="font-bold text-coffee">
          Code {applique.code} : -{applique.pourcentage} %
        </span>
        <button
          type="button"
          onClick={onRetirer}
          className="font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase hover:text-coffee"
        >
          Retirer
        </button>
      </div>
    );
  }

  if (!ouvert) {
    return (
      <button
        type="button"
        onClick={() => setOuvert(true)}
        className={`text-left text-[12.5px] text-clay underline underline-offset-2 hover:text-coffee ${className}`}
      >
        J&apos;ai un code promo
      </button>
    );
  }

  return (
    <div className={className}>
      <label className="block">
        <span className="block font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
          Code promo
        </span>
        <div className="mt-1.5 flex gap-2">
          <input
            type="text"
            value={code}
            maxLength={30}
            autoCapitalize="characters"
            onChange={(e) => onCode(e.target.value.toUpperCase().replace(/\s/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (code.trim() && !enCours) onAppliquer();
              }
            }}
            placeholder="NOEL20"
            className="min-w-0 flex-1 rounded-2xl border-[1.5px] border-coffee/[.14] bg-white px-3.5 py-3 font-sans text-[15px] text-coffee uppercase focus:border-brownred/50 focus:outline-none"
          />
          <button
            type="button"
            disabled={!code.trim() || enCours}
            onClick={onAppliquer}
            className="shrink-0 rounded-full bg-coffee/[0.07] px-5 font-sans text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase disabled:opacity-50"
          >
            {enCours ? "…" : "Appliquer"}
          </button>
        </div>
      </label>
      {message && (
        <p role="status" className="mt-1.5 text-[12px] leading-[1.5] text-brownred">
          {message}
        </p>
      )}
    </div>
  );
}
