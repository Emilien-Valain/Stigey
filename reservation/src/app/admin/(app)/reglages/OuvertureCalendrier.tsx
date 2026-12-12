"use client";

import { useState } from "react";
import { enregistrerOuverture } from "@/lib/actions/reglages-admin";
import { finOuverture, MOIS_LONGS } from "@/lib/calendrier";

const OPTIONS = [1, 2, 3, 6, 12];

export default function OuvertureCalendrier({ ouvertureInitiale }: { ouvertureInitiale: number }) {
  const [mois, setMois] = useState(ouvertureInitiale);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState("");
  const fin = finOuverture(mois);

  async function enregistrer() {
    setEnvoi(true);
    await enregistrerOuverture(mois);
    setEnvoi(false);
    setMessage("Ouverture du calendrier enregistrée");
  }

  return (
    <div className="mt-10">
      <h2 className="font-serif text-[29px] font-normal md:text-[36px]">Ouverture du calendrier</h2>

      <div className="mt-5 max-w-[620px] rounded-[18px] bg-white p-6">
        <p className="text-[13.5px] leading-[1.65] text-clay">
          Jusqu&apos;où les clientes peuvent réserver en ligne. Depuis l&apos;admin, vous pouvez
          toujours réserver plus loin.
        </p>
        <p className="mt-[22px] font-serif text-[22px] leading-snug">
          Les clientes peuvent réserver jusqu&apos;à la fin du mois de{" "}
          <span className="text-brownred">
            {MOIS_LONGS[fin.getMonth()]} {fin.getFullYear()}
          </span>
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {OPTIONS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setMois(v);
                setMessage("");
              }}
              className={`min-h-[46px] rounded-full border px-5 text-[11px] font-bold tracking-[0.12em] uppercase ${
                mois === v
                  ? "border-coffee bg-coffee text-ivory"
                  : "border-coffee/[.18] bg-white text-coffee"
              }`}
            >
              {v} mois
            </button>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3.5 border-t border-coffee/[0.09] pt-5">
          <button
            type="button"
            disabled={envoi}
            onClick={enregistrer}
            className="min-h-[48px] rounded-full bg-coffee px-[26px] py-[15px] font-sans text-[10.5px] font-bold tracking-[0.15em] text-ivory uppercase disabled:opacity-60"
          >
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </button>
          <div className="text-[12.5px] text-taupe">{message || "Par défaut : 3 mois."}</div>
        </div>
      </div>
    </div>
  );
}
