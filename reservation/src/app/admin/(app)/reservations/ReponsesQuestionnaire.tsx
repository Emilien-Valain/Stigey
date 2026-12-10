"use client";

import { useEffect, useState } from "react";
import {
  listerReponsesPrecedentes,
  type ReponsesPrecedentes,
} from "@/lib/actions/reservations-admin";
import { jourCourtLabel } from "@/lib/calendrier";
import { valeurLabel, type ReponseFigee } from "@/lib/questionnaire";

const TITRE = "font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase";

// Détail d'une Réservation : réponses au Questionnaire (ADR-0014), puis celles
// des Réservations précédentes du même email.
export default function ReponsesQuestionnaire({
  reservationId,
  reponses,
  avecEmail,
}: {
  reservationId: string;
  reponses: ReponseFigee[];
  avecEmail: boolean;
}) {
  const [precedentes, setPrecedentes] = useState<ReponsesPrecedentes[] | null>(null);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    if (!avecEmail) return;
    let annule = false;
    listerReponsesPrecedentes(reservationId).then((resultat) => {
      if (annule) return;
      if (resultat.error) setErreur(resultat.error);
      else setPrecedentes(resultat.reservations ?? []);
    });
    return () => {
      annule = true;
    };
  }, [reservationId, avecEmail]);

  const aPrecedentes = (precedentes?.length ?? 0) > 0;
  if (reponses.length === 0 && !aPrecedentes && !erreur) return null;

  return (
    <div className="mt-5 flex flex-col gap-4">
      {reponses.length > 0 && (
        <section aria-label="Questionnaire">
          <div className={TITRE}>Questionnaire</div>
          <ListeReponses reponses={reponses} />
        </section>
      )}
      {aPrecedentes && (
        <section aria-label="Réponses précédentes">
          <div className={TITRE}>Réponses précédentes (même email)</div>
          <div className="mt-2 flex flex-col gap-2.5">
            {precedentes!.map((p) => (
              <div key={p.id} className="rounded-[12px] bg-coffee/[0.04] px-3.5 py-3">
                <div className="text-[12px] font-bold text-coffee">
                  {jourCourtLabel(p.jour)} · {p.prestation}
                </div>
                <ListeReponses reponses={p.reponses} />
              </div>
            ))}
          </div>
        </section>
      )}
      {erreur && <p className="text-[12px] text-brownred">{erreur}</p>}
    </div>
  );
}

function ListeReponses({ reponses }: { reponses: ReponseFigee[] }) {
  return (
    <dl className="mt-1.5 flex flex-col gap-1.5">
      {reponses.map((r, i) => (
        <div key={i} className="text-[13px] leading-[1.5]">
          <dt className="text-clay">{r.question}</dt>
          <dd className="font-bold text-coffee">{valeurLabel(r.valeur)}</dd>
        </div>
      ))}
    </dl>
  );
}
