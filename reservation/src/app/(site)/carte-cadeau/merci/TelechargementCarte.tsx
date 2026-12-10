"use client";

import { useEffect, useState } from "react";
import { statutCarteDeLaSession } from "@/lib/actions/cartes-cadeaux-publiques";
import { effacerBrouillonCarte } from "@/lib/carte-cadeau/brouillon";
import type { StatutCarteDeLaSession } from "@/lib/carte-cadeau/carte-de-la-session";

// Le webhook crée la carte quelques secondes après le paiement : on vérifie
// toutes les 2 s pendant 30 s, puis on renvoie à l'e-mail.
const INTERVALLE_MS = 2000;
const ESSAIS_MAX = 15;

export default function TelechargementCarte({
  sessionId,
  statutInitial,
  intervalleMs = INTERVALLE_MS,
}: {
  sessionId: string | null;
  statutInitial: StatutCarteDeLaSession;
  intervalleMs?: number;
}) {
  const [statut, setStatut] = useState(statutInitial);

  // L'achat est fait : le brouillon du formulaire n'a plus lieu d'être.
  useEffect(() => effacerBrouillonCarte(), []);

  useEffect(() => {
    if (statut !== "en_preparation" || !sessionId) return;
    let essais = 0;
    let arrete = false;
    const minuterie = window.setInterval(async () => {
      essais += 1;
      const suivant = await statutCarteDeLaSession(sessionId).catch(() => "en_preparation" as const);
      if (arrete) return;
      if (suivant !== "en_preparation") setStatut(suivant);
      else if (essais >= ESSAIS_MAX) setStatut("indisponible");
    }, intervalleMs);
    return () => {
      arrete = true;
      window.clearInterval(minuterie);
    };
  }, [statut, sessionId, intervalleMs]);

  return (
    <div aria-live="polite">
      {statut === "prete" && sessionId && (
        <a
          href={`/carte-cadeau/merci/pdf?session_id=${encodeURIComponent(sessionId)}`}
          download
          className="mt-6 inline-block rounded-full bg-brownred px-8 py-4 text-center font-sans text-xs font-bold tracking-[0.12em] text-ivory uppercase transition-all duration-200 hover:brightness-110 active:scale-[0.98]"
        >
          Télécharger la carte (PDF)
        </a>
      )}
      {statut === "en_preparation" && (
        <p className="mt-6 inline-flex items-center gap-2.5 rounded-full bg-white px-5 py-3 text-[13.5px] text-clay">
          <span
            aria-hidden
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brownred/25 border-t-brownred motion-reduce:animate-none"
          />
          Carte en préparation…
        </p>
      )}
    </div>
  );
}
