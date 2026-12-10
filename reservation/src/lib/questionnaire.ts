// Questionnaire par Prestation (CONTEXT.md : Questionnaire, ADR-0014). Module
// pur, partagé entre le tunnel public, l'admin et les Server Actions. Les
// règles qui comptent (questions obligatoires, réponses possibles) sont
// revérifiées en base par figer_reponses (0013_questionnaires.sql).
import { uuidValide, type Validation } from "@/lib/validation";

export const TYPES_QUESTION = ["texte", "choix_unique", "choix_multiple", "oui_non"] as const;
export type TypeQuestion = (typeof TYPES_QUESTION)[number];

export const LIBELLES_TYPE: Record<TypeQuestion, string> = {
  texte: "Texte court",
  choix_unique: "Choix unique",
  choix_multiple: "Choix multiples",
  oui_non: "Oui / Non",
};

export type Question = {
  id: string;
  libelle: string;
  type: TypeQuestion;
  // Réponses possibles, seulement pour les questions à choix.
  choix: string[];
  obligatoire: boolean;
};

export type ValeurReponse = string | string[] | boolean;
// Réponses en cours de saisie, par id de question.
export type Reponses = Record<string, ValeurReponse>;

// Réponse figée sur la Réservation (colonne reservations.reponses).
export type ReponseFigee = { question: string; type: TypeQuestion; valeur: ValeurReponse };

export const TEXTE_COURT_MAX = 200;

// Questionnaire modifié par la praticienne pendant la saisie (figer_reponses).
export const QUESTIONNAIRE_A_RECHARGER =
  "Les questions de ce soin ont changé entre-temps : rechargez la page puis réessayez.";

export function estErreurQuestionnaire(message: string): boolean {
  return message.includes("reponses_invalides") || message.includes("reponse_obligatoire_manquante");
}
export const LIBELLE_QUESTION_MAX = 200;
export const CHOIX_MAX = 20;
export const LIBELLE_CHOIX_MAX = 80;
const QUESTIONS_MAX = 20;

export function estChoix(type: TypeQuestion): boolean {
  return type === "choix_unique" || type === "choix_multiple";
}

export function reponseDonnee(valeur: ValeurReponse | undefined): boolean {
  if (valeur === undefined) return false;
  if (typeof valeur === "boolean") return true;
  if (typeof valeur === "string") return valeur.trim() !== "";
  return valeur.length > 0;
}

// Toutes les questions obligatoires ont une réponse (tunnel public).
export function questionnaireComplet(questions: Question[], reponses: Reponses): boolean {
  return questions.every((q) => !q.obligatoire || reponseDonnee(reponses[q.id]));
}

// Seulement les réponses données : une question facultative laissée vide
// n'est pas envoyée.
export function reponsesAEnvoyer(reponses: Reponses): Reponses {
  return Object.fromEntries(Object.entries(reponses).filter(([, v]) => reponseDonnee(v)));
}

export function valeurLabel(valeur: ValeurReponse): string {
  if (typeof valeur === "boolean") return valeur ? "Oui" : "Non";
  if (Array.isArray(valeur)) return valeur.join(", ");
  return valeur;
}

// Forme des réponses reçues par une Server Action (joignable en POST direct) :
// le contenu exact est contrôlé en base contre les questions de la Prestation.
export function validerReponses(brut: unknown): Validation<Reponses> {
  const invalide: Validation<Reponses> = { ok: false, erreur: "Réponses invalides." };
  if (brut === undefined || brut === null) return { ok: true, valeur: {} };
  if (typeof brut !== "object" || Array.isArray(brut)) return invalide;
  const entrees = Object.entries(brut as Record<string, unknown>);
  if (entrees.length > QUESTIONS_MAX) return invalide;
  for (const [cle, valeur] of entrees) {
    if (!uuidValide(cle)) return invalide;
    const ok =
      typeof valeur === "boolean" ||
      (typeof valeur === "string" && valeur.length <= TEXTE_COURT_MAX) ||
      (Array.isArray(valeur) &&
        valeur.length <= CHOIX_MAX &&
        valeur.every((v) => typeof v === "string" && v.length <= LIBELLE_CHOIX_MAX));
    if (!ok) return invalide;
  }
  return { ok: true, valeur: brut as Reponses };
}

export type QuestionValidee = Omit<Question, "id"> & { id?: string };

// Questions saisies par la praticienne dans la fiche Prestation.
export function validerQuestions(brut: unknown): Validation<QuestionValidee[]> {
  const invalide = (erreur: string): Validation<QuestionValidee[]> => ({ ok: false, erreur });
  if (brut === undefined) return { ok: true, valeur: [] };
  if (!Array.isArray(brut) || brut.length > QUESTIONS_MAX) return invalide("Questions invalides.");

  const questions: QuestionValidee[] = [];
  for (const entree of brut) {
    if (typeof entree !== "object" || entree === null) return invalide("Questions invalides.");
    const q = entree as Record<string, unknown>;
    const libelle = typeof q.libelle === "string" ? q.libelle.trim() : "";
    if (!libelle || libelle.length > LIBELLE_QUESTION_MAX) {
      return invalide(`Chaque question a un libellé (${LIBELLE_QUESTION_MAX} caractères max).`);
    }
    if (q.id !== undefined && !uuidValide(q.id)) return invalide("Questions invalides.");
    if (!TYPES_QUESTION.includes(q.type as TypeQuestion)) return invalide("Questions invalides.");
    const type = q.type as TypeQuestion;
    if (typeof q.obligatoire !== "boolean") return invalide("Questions invalides.");

    let choix: string[] = [];
    if (estChoix(type)) {
      if (!Array.isArray(q.choix) || !q.choix.every((c) => typeof c === "string")) {
        return invalide("Questions invalides.");
      }
      choix = (q.choix as string[]).map((c) => c.trim()).filter((c) => c !== "");
      if (choix.length < 2 || choix.length > CHOIX_MAX) {
        return invalide(`« ${libelle} » : proposez entre 2 et ${CHOIX_MAX} réponses.`);
      }
      if (choix.some((c) => c.length > LIBELLE_CHOIX_MAX)) {
        return invalide(`« ${libelle} » : une réponse ne dépasse pas ${LIBELLE_CHOIX_MAX} caractères.`);
      }
      if (new Set(choix).size !== choix.length) {
        return invalide(`« ${libelle} » : deux réponses sont identiques.`);
      }
    }

    questions.push({
      ...(q.id !== undefined ? { id: q.id as string } : {}),
      libelle,
      type,
      choix,
      obligatoire: q.obligatoire,
    });
  }
  const ids = questions.flatMap((q) => (q.id ? [q.id] : []));
  if (new Set(ids).size !== ids.length) return invalide("Questions invalides.");
  return { ok: true, valeur: questions };
}
