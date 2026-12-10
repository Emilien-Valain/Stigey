"use client";

import {
  TEXTE_COURT_MAX,
  type Question,
  type Reponses,
  type ValeurReponse,
} from "@/lib/questionnaire";

// Saisie des réponses au Questionnaire d'une Prestation (ADR-0014), dans le
// tunnel public (`site`) ou par la praticienne (`admin`, tout est facultatif).
// Pas de champ libre long ni d'option « Autre » : aucune donnée de santé ne
// doit entrer (ADR-0005), d'où l'avertissement en tête.
const STYLES = {
  site: {
    etiquette: "block font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase",
    champ:
      "mt-1.5 w-full rounded-2xl border-[1.5px] border-coffee/[.14] bg-white px-3.5 py-3.5 font-sans text-[15px] text-coffee transition-colors duration-200 focus:border-brownred/50 focus:outline-none md:mt-2",
    option: "text-[14px] text-coffee",
  },
  admin: {
    etiquette: "mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase",
    champ: "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee",
    option: "text-[13.5px] text-coffee",
  },
} as const;

export const AVERTISSEMENT_SANTE =
  "Ne renseignez aucune information de santé ici : on en parle de vive voix au début du soin.";

export default function ChampsQuestionnaire({
  questions,
  reponses,
  onChange,
  contexte,
}: {
  questions: Question[];
  reponses: Reponses;
  onChange: (reponses: Reponses) => void;
  contexte: "site" | "admin";
}) {
  if (questions.length === 0) return null;
  const s = STYLES[contexte];

  function repondre(id: string, valeur: ValeurReponse | undefined) {
    const suivantes = { ...reponses };
    if (valeur === undefined) delete suivantes[id];
    else suivantes[id] = valeur;
    onChange(suivantes);
  }

  function mention(q: Question) {
    if (contexte === "admin") return null;
    return (
      <span className="font-normal tracking-normal normal-case">
        {q.obligatoire ? " *" : " (facultatif)"}
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      <p className="rounded-2xl bg-cottonrose/30 px-4 py-3 text-[12.5px] leading-[1.6] text-[#5c1a18]">
        {AVERTISSEMENT_SANTE}
      </p>
      {questions.map((q) => {
        const valeur = reponses[q.id];
        if (q.type === "texte") {
          return (
            <label key={q.id} className="block">
              <span className={s.etiquette}>
                {q.libelle}
                {mention(q)}
              </span>
              <input
                type="text"
                maxLength={TEXTE_COURT_MAX}
                value={typeof valeur === "string" ? valeur : ""}
                onChange={(e) => repondre(q.id, e.target.value)}
                className={s.champ}
              />
            </label>
          );
        }

        const options =
          q.type === "oui_non"
            ? [
                { libelle: "Oui", coche: valeur === true, choisir: () => repondre(q.id, true) },
                { libelle: "Non", coche: valeur === false, choisir: () => repondre(q.id, false) },
              ]
            : q.choix.map((c) => {
                const choisis = Array.isArray(valeur) ? valeur : [];
                return {
                  libelle: c,
                  coche: q.type === "choix_unique" ? valeur === c : choisis.includes(c),
                  choisir: () => {
                    if (q.type === "choix_unique") return repondre(q.id, c);
                    // Garde l'ordre des réponses possibles.
                    const suivants = choisis.includes(c)
                      ? choisis.filter((x) => x !== c)
                      : q.choix.filter((x) => x === c || choisis.includes(x));
                    repondre(q.id, suivants.length > 0 ? suivants : undefined);
                  },
                };
              });
        const multiple = q.type === "choix_multiple";

        return (
          <fieldset key={q.id}>
            <legend className={s.etiquette}>
              {q.libelle}
              {mention(q)}
            </legend>
            <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
              {options.map((o) => (
                <label key={o.libelle} className="flex min-h-[44px] items-center gap-2.5">
                  <input
                    type={multiple ? "checkbox" : "radio"}
                    name={`question-${q.id}`}
                    checked={o.coche}
                    onChange={o.choisir}
                    className="h-5 w-5 accent-brownred"
                  />
                  <span className={s.option}>{o.libelle}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
