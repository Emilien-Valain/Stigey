import { emailValide } from "@/lib/validation";

// Contrôles de saisie communs aux actions de l'admin. Hors des fichiers
// "use server" : ceux-ci n'exportent que des actions.

// "YYYY-MM-DD" et une vraie date du calendrier (pas de 31 février).
export function dateIsoValide(valeur: unknown): valeur is string {
  if (typeof valeur !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valeur)) return false;
  const [a, m, j] = valeur.split("-").map(Number);
  const date = new Date(Date.UTC(a, m - 1, j));
  return date.getUTCFullYear() === a && date.getUTCMonth() === m - 1 && date.getUTCDate() === j;
}

export function heureValide(valeur: unknown): valeur is string {
  return typeof valeur === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(valeur);
}

// Date du jour à Paris, comme la base (vue cartes_cadeaux_etat, jour_passe).
export function aujourdhuiAParis(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

export function texte(valeur: unknown, max = 120): string | null {
  if (typeof valeur !== "string") return null;
  const propre = valeur.replace(/\s+/g, " ").trim();
  return propre.length > 0 && propre.length <= max ? propre : null;
}

export const CONTACT_MANQUANT = "Indiquez un email ou un téléphone pour prévenir le client.";

// Coordonnées saisies par la praticienne (ADR-0012) : email facultatif, mais
// au moins un email ou un téléphone. Vide -> null.
export function validerContact(
  email: unknown,
  telephone: unknown,
): { error: string } | { email: string | null; telephone: string | null } {
  const e = typeof email === "string" ? email.trim() : "";
  const t = typeof telephone === "string" ? telephone.trim().slice(0, 30) : "";
  if (e && (e.length > 254 || !emailValide(e))) return { error: "Adresse email invalide." };
  if (!e && !t) return { error: CONTACT_MANQUANT };
  return { email: e || null, telephone: t || null };
}
