"use client";

import { useState } from "react";
import Link from "next/link";
import { payerCommandeCarte } from "@/lib/actions/cartes-cadeaux-publiques";

// Acceptation des CGV puis redirection vers Stripe Checkout (ADR-0015).
export default function PaiementCommande({ jeton, prix }: { jeton: string; prix: string }) {
  const [cgvAcceptees, setCgvAcceptees] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  async function payer(e: React.FormEvent) {
    e.preventDefault();
    if (!cgvAcceptees) {
      setErreur("Acceptez les conditions de vente des cartes cadeaux.");
      return;
    }
    setEnvoi(true);
    setErreur("");
    const resultat = await payerCommandeCarte(jeton, true);
    if ("url" in resultat) {
      window.location.assign(resultat.url);
      return;
    }
    setEnvoi(false);
    setErreur(resultat.erreur);
  }

  return (
    <form onSubmit={payer} className="mt-5">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          name="cgvAcceptees"
          checked={cgvAcceptees}
          onChange={(e) => setCgvAcceptees(e.target.checked)}
          className="mt-0.5 h-[20px] w-[20px] shrink-0 cursor-pointer accent-brownred"
        />
        <span className="text-[13px] leading-[1.6] text-clay">
          J&apos;ai lu et j&apos;accepte les{" "}
          <Link
            href="/cgv-cartes-cadeaux"
            target="_blank"
            className="font-bold text-coffee underline underline-offset-2"
          >
            conditions de vente des cartes cadeaux
          </Link>
          .
        </span>
      </label>
      <button
        type="submit"
        disabled={envoi}
        className="mt-5 w-full rounded-full bg-brownred py-4 font-sans text-sm font-bold tracking-[0.04em] text-ivory transition-all duration-200 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-coffee active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
      >
        {envoi ? "Redirection vers le paiement…" : `Payer ${prix}`}
      </button>
      <div aria-live="polite">
        {erreur && (
          <p
            role="alert"
            className="mt-4 rounded-2xl border border-brownred/20 bg-cottonrose/30 px-4 py-3 text-[12.5px] leading-[1.6] text-[#5c1a18]"
          >
            {erreur}
          </p>
        )}
      </div>
    </form>
  );
}
