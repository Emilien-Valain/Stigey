"use client";

import { useState } from "react";
import Modal from "@/components/admin/Modal";
import {
  enregistrerPromotion,
  supprimerPromotion,
  terminerPromotion,
} from "@/lib/actions/promotions-admin";
import type { ResultatAction } from "@/lib/actions/resultat";
import type { Promotion, StatutPromotion } from "@/lib/promotion/types";

// Voir CONTEXT.md : Promotion. Libellés préparés par la page (serveur).
export type PromotionItem = Promotion & {
  soins: string[];
  periode: string; // « Du 1 janvier 2027 au 31 janvier 2027 »
  statut: StatutPromotion;
  nbReservations: number;
  nbCartes: number;
  utilisations: number; // code seulement : non annulées, non remboursées
};

// Prestations actives, groupées par Catégorie dans l'ordre de la praticienne.
export type GroupeSoins = {
  id: string;
  nom: string;
  soins: { id: string; nom: string }[];
};

type Form = {
  id?: string;
  nom: string;
  nomPublic: boolean;
  pourcentage: number;
  debut: string;
  fin: string;
  prestationIds: string[];
  code: string; // vide = automatique
  plafond: string; // vide = illimité
  uneFoisParClient: boolean;
  codeVerrouille: boolean; // déjà utilisé : le code ne change plus
};

const LABEL_STATUT: Record<StatutPromotion, string> = {
  a_venir: "À venir",
  en_cours: "En cours",
  terminee: "Terminée",
};

// Même puce que StatusChip, couleurs propres aux statuts d'une promotion.
const COULEUR_STATUT: Record<StatutPromotion, string> = {
  en_cours: "bg-sunflower text-coffee",
  a_venir: "bg-cottonrose text-coffee",
  terminee: "bg-taupe/20 text-clay",
};

function PuceStatut({ statut }: { statut: StatutPromotion }) {
  return (
    <span
      className={`inline-block shrink-0 rounded-full px-[11px] py-[5px] text-[9.5px] font-bold tracking-[0.14em] whitespace-nowrap uppercase ${COULEUR_STATUT[statut]}`}
    >
      {LABEL_STATUT[statut]}
    </span>
  );
}

// « 12 / 20 utilisations », ou « 3 utilisations » sans plafond.
export function compteurUtilisations(
  utilisations: number,
  plafond: number | null,
): string {
  const mot = (plafond ?? utilisations) > 1 ? "utilisations" : "utilisation";
  return plafond === null
    ? `${utilisations} ${mot}`
    : `${utilisations} / ${plafond} ${mot}`;
}

// Lien qui préremplit le code dans le tunnel de réservation.
export function lienCode(origine: string, code: string): string {
  return `${origine}/reservation?code=${encodeURIComponent(code)}`;
}

function usages(p: PromotionItem): string {
  if (p.nbReservations === 0 && p.nbCartes === 0) return "Pas encore utilisée";
  const parties = [];
  if (p.nbReservations > 0) {
    parties.push(
      `${p.nbReservations} ${p.nbReservations > 1 ? "réservations" : "réservation"}`,
    );
  }
  if (p.nbCartes > 0) {
    parties.push(
      `${p.nbCartes} ${p.nbCartes > 1 ? "cartes cadeaux" : "carte cadeau"}`,
    );
  }
  return parties.join(" · ");
}

const BOUTON_PRINCIPAL =
  "min-h-[48px] flex-1 rounded-full bg-sunflower text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase disabled:opacity-60";
const BOUTON_SECONDAIRE =
  "min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase";
const CHAMP_SAISIE =
  "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee";

export default function PromotionsClient({
  promotions,
  groupes,
  aujourdhui,
}: {
  promotions: PromotionItem[];
  groupes: GroupeSoins[];
  aujourdhui: string; // "YYYY-MM-DD", jour de Paris
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [aTerminer, setATerminer] = useState<PromotionItem | null>(null);
  const [aSupprimer, setASupprimer] = useState<PromotionItem | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [copie, setCopie] = useState<string | null>(null);

  async function copierLien(p: PromotionItem) {
    if (!p.code) return;
    await navigator.clipboard.writeText(
      lienCode(window.location.origin, p.code),
    );
    setCopie(p.id);
  }

  // Seuls les soins encore proposés restent cochés : ce qu'on voit est ce
  // qu'on enregistre.
  const soinsActifs = new Set(groupes.flatMap((g) => g.soins.map((s) => s.id)));

  function ouvrir(p?: PromotionItem) {
    setErreur("");
    setForm(
      p
        ? {
            id: p.id,
            nom: p.nom,
            nomPublic: p.nomPublic,
            pourcentage: p.pourcentage,
            debut: p.debut,
            fin: p.fin,
            prestationIds: p.prestationIds.filter((id) => soinsActifs.has(id)),
            code: p.code ?? "",
            plafond: p.plafond === null ? "" : String(p.plafond),
            uneFoisParClient: p.uneFoisParClient,
            codeVerrouille:
              p.code !== null && (p.nbReservations > 0 || p.nbCartes > 0),
          }
        : {
            nom: "",
            nomPublic: false,
            pourcentage: 20,
            debut: aujourdhui,
            fin: "",
            prestationIds: [],
            code: "",
            plafond: "",
            uneFoisParClient: true,
            codeVerrouille: false,
          },
    );
  }

  async function executer(action: () => Promise<ResultatAction>) {
    setEnvoi(true);
    const resultat = await action();
    setEnvoi(false);
    if (resultat.error) {
      setErreur(resultat.error);
      return false;
    }
    return true;
  }

  async function enregistrer() {
    if (!form) return;
    if (!form.nom.trim()) return setErreur("Le nom est nécessaire.");
    if (!form.debut || !form.fin)
      return setErreur("Indiquez une date de début et une date de fin.");
    if (form.prestationIds.length === 0)
      return setErreur("Choisissez au moins un soin.");
    const code = form.code.trim();
    const plafond = code && form.plafond.trim() ? Number(form.plafond) : null;
    if (plafond !== null && (!Number.isInteger(plafond) || plafond < 1)) {
      return setErreur(
        "Le nombre d'utilisations doit être un nombre entier d'au moins 1, ou vide.",
      );
    }
    const ok = await executer(() =>
      enregistrerPromotion({
        id: form.id,
        nom: form.nom.trim(),
        nomPublic: code ? false : form.nomPublic,
        pourcentage: form.pourcentage,
        debut: form.debut,
        fin: form.fin,
        prestationIds: form.prestationIds,
        code: code || null,
        plafond,
        uneFoisParClient: form.uneFoisParClient,
      }),
    );
    if (ok) setForm(null);
  }

  async function confirmerTerminer() {
    if (!aTerminer) return;
    const ok = await executer(() => terminerPromotion(aTerminer.id));
    if (ok) setATerminer(null);
  }

  async function confirmerSuppression() {
    if (!aSupprimer) return;
    const ok = await executer(() => supprimerPromotion(aSupprimer.id));
    if (ok) setASupprimer(null);
  }

  function basculerSoin(id: string, coche: boolean) {
    setForm((f) =>
      f
        ? {
            ...f,
            prestationIds: coche
              ? [...new Set([...f.prestationIds, id])]
              : f.prestationIds.filter((x) => x !== id),
          }
        : f,
    );
  }

  // Coche ou décoche les soins actuels de la catégorie (pas de règle
  // dynamique : un soin ajouté plus tard n'entre pas seul dans la promotion).
  function basculerCategorie(groupe: GroupeSoins, coche: boolean) {
    const ids = groupe.soins.map((s) => s.id);
    setForm((f) =>
      f
        ? {
            ...f,
            prestationIds: coche
              ? [...new Set([...f.prestationIds, ...ids])]
              : f.prestationIds.filter((x) => !ids.includes(x)),
          }
        : f,
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3.5">
        <div>
          <div className="font-sans text-[9.5px] font-bold tracking-[0.22em] text-brownred uppercase">
            Catalogue
          </div>
          <h1 className="mt-2 font-serif text-[29px] font-normal md:text-[36px]">
            Promotions
          </h1>
        </div>
        <button
          type="button"
          onClick={() => ouvrir()}
          className="min-h-[46px] rounded-full bg-sunflower px-[22px] py-3.5 font-sans text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase"
        >
          Nouvelle promotion
        </button>
      </div>

      {promotions.length === 0 ? (
        <div className="mt-5 rounded-[18px] bg-white p-[44px_26px] text-center">
          <div className="mx-auto h-11 w-11 rounded-full bg-cottonrose" />
          <div className="mt-4 font-serif text-[22px]">Aucune promotion</div>
          <p className="mx-auto mt-2 max-w-[360px] text-[13px] leading-[1.6] text-clay">
            Une promotion baisse le prix de soins choisis, en pourcentage, entre
            deux dates. Le prix réduit s&apos;affiche et s&apos;applique tout
            seul sur le site.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
          {promotions.map((p) => {
            const utilisee = p.nbReservations > 0 || p.nbCartes > 0;
            return (
              <article
                key={p.id}
                aria-label={p.nom}
                className="flex flex-col rounded-[18px] bg-white p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-serif text-xl leading-tight">
                    {p.nom}
                  </div>
                  <PuceStatut statut={p.statut} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[10.5px] font-bold tracking-[0.13em] text-brownred uppercase">
                  <span>-{p.pourcentage} %</span>
                  <span className="h-[3px] w-[3px] rounded-full bg-sand" />
                  <span>{p.periode}</span>
                </div>
                {p.code !== null && (
                  <div className="mt-1.5 font-sans text-[10.5px] font-bold tracking-[0.13em] text-coffee uppercase">
                    Code {p.code} ·{" "}
                    {compteurUtilisations(p.utilisations, p.plafond)}
                    {p.uneFoisParClient && (
                      <span className="text-taupe"> · une fois par client</span>
                    )}
                  </div>
                )}
                {p.nomPublic && p.code === null && (
                  <div className="mt-1.5 font-sans text-[9.5px] font-bold tracking-[0.16em] text-taupe uppercase">
                    Nom affiché sur le site
                  </div>
                )}
                <div className="mt-3.5 font-sans text-[9.5px] font-bold tracking-[0.18em] text-taupe uppercase">
                  Soins
                </div>
                <p className="mt-1 text-[12.5px] leading-[1.55] text-clay">
                  {p.soins.join(", ")}
                </p>
                <p className="mt-2.5 text-[12.5px] leading-[1.55] text-coffee">
                  {usages(p)}
                </p>
                <div className="mt-auto flex flex-wrap gap-2 pt-[18px]">
                  {p.code !== null && (
                    <button
                      type="button"
                      onClick={() => copierLien(p)}
                      aria-label={`Copier le lien du code ${p.code}`}
                      className="min-h-[44px] rounded-full bg-coffee/[0.06] px-4 text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
                    >
                      {copie === p.id ? "Lien copié" : "Copier le lien"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => ouvrir(p)}
                    aria-label={`Modifier ${p.nom}`}
                    className="min-h-[44px] flex-1 rounded-full bg-coffee/[0.06] px-4 text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
                  >
                    Modifier
                  </button>
                  {p.statut === "en_cours" && (
                    <button
                      type="button"
                      onClick={() => {
                        setATerminer(p);
                        setErreur("");
                      }}
                      aria-label={`Terminer ${p.nom} maintenant`}
                      className="min-h-[44px] rounded-full bg-coffee/[0.06] px-4 text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
                    >
                      Terminer maintenant
                    </button>
                  )}
                  {!utilisee && (
                    <button
                      type="button"
                      onClick={() => {
                        setASupprimer(p);
                        setErreur("");
                      }}
                      aria-label={`Supprimer ${p.nom}`}
                      className="min-h-[44px] rounded-full border border-brownred/35 px-4 text-[10px] font-bold tracking-[0.14em] text-brownred uppercase"
                    >
                      Supprimer
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {form && (
        <Modal onClose={() => setForm(null)} maxWidth="560px">
          <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
            Promotion
          </div>
          <div className="mt-1.5 font-serif text-[25px]">
            {form.id ? "Modifier la promotion" : "Nouvelle promotion"}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-2">
            <div className="md:col-span-2">
              <Champ label="Nom">
                <input
                  value={form.nom}
                  maxLength={80}
                  placeholder="Offre de janvier"
                  onChange={(e) => setForm({ ...form, nom: e.target.value })}
                  className={CHAMP_SAISIE}
                />
              </Champ>
            </div>
            <div className="md:col-span-2">
              <Champ label="Code promo (facultatif)">
                <input
                  value={form.code}
                  maxLength={30}
                  placeholder="NOEL20"
                  disabled={form.codeVerrouille}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      code: e.target.value.toUpperCase().replace(/\s/g, ""),
                    })
                  }
                  className={`${CHAMP_SAISIE} uppercase disabled:opacity-60`}
                />
              </Champ>
              <p className="mt-1.5 text-[12px] leading-[1.5] text-clay">
                {form.codeVerrouille
                  ? "Ce code a déjà servi : il ne peut plus changer."
                  : form.code.trim()
                    ? "La promotion n'est pas affichée sur le site : elle ne s'applique qu'avec ce code."
                    : "Sans code, la promotion est affichée et s'applique toute seule sur le site."}
              </p>
            </div>
            {form.code.trim() && (
              <>
                <div className="md:col-span-2">
                  <Champ label="Nombre d'utilisations (vide = illimité)">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={form.plafond}
                      placeholder="Illimité"
                      onChange={(e) =>
                        setForm({ ...form, plafond: e.target.value })
                      }
                      className={CHAMP_SAISIE}
                    />
                  </Champ>
                </div>
                <label className="flex min-h-[44px] items-center gap-3 md:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.uneFoisParClient}
                    onChange={(e) =>
                      setForm({ ...form, uneFoisParClient: e.target.checked })
                    }
                    className="h-5 w-5 accent-brownred"
                  />
                  <span className="text-[13.5px] leading-[1.4] text-coffee">
                    Une fois par client (même email ou même téléphone)
                  </span>
                </label>
              </>
            )}
            {!form.code.trim() && (
              <label className="flex min-h-[44px] items-center gap-3 md:col-span-2">
                <input
                  type="checkbox"
                  checked={form.nomPublic}
                  onChange={(e) =>
                    setForm({ ...form, nomPublic: e.target.checked })
                  }
                  className="h-5 w-5 accent-brownred"
                />
                <span className="text-[13.5px] leading-[1.4] text-coffee">
                  Afficher le nom sur le site
                </span>
              </label>
            )}
            <div className="md:col-span-2">
              <Champ label="Réduction (%)">
                <input
                  type="number"
                  min={1}
                  max={90}
                  step={1}
                  value={String(form.pourcentage)}
                  onChange={(e) =>
                    setForm({ ...form, pourcentage: Number(e.target.value) })
                  }
                  className={CHAMP_SAISIE}
                />
              </Champ>
            </div>
            <div>
              <Champ label="Début">
                <input
                  type="date"
                  value={form.debut}
                  onChange={(e) => setForm({ ...form, debut: e.target.value })}
                  className={CHAMP_SAISIE}
                />
              </Champ>
            </div>
            <div>
              <Champ label="Fin (incluse)">
                <input
                  type="date"
                  value={form.fin}
                  min={form.debut || undefined}
                  onChange={(e) => setForm({ ...form, fin: e.target.value })}
                  className={CHAMP_SAISIE}
                />
              </Champ>
            </div>

            <fieldset className="md:col-span-2">
              <legend className="mb-1.5 font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
                Soins concernés
              </legend>
              <p className="text-[12.5px] leading-[1.55] text-clay">
                La réduction s&apos;applique à toutes les variantes des soins
                cochés. Un soin ajouté plus tard n&apos;entre pas seul dans la
                promotion.
              </p>
              {groupes.length === 0 && (
                <p className="mt-2 text-[12.5px] text-clay">
                  Aucun soin au catalogue.
                </p>
              )}
              <div className="mt-3 flex flex-col gap-3">
                {groupes.map((g) => {
                  const toutCoche = g.soins.every((s) =>
                    form.prestationIds.includes(s.id),
                  );
                  return (
                    <div
                      key={g.id}
                      className="rounded-[12px] bg-coffee/[0.04] p-3"
                    >
                      <label className="flex min-h-[40px] items-center gap-3">
                        <input
                          type="checkbox"
                          checked={toutCoche}
                          onChange={(e) =>
                            basculerCategorie(g, e.target.checked)
                          }
                          aria-label={`Toute la catégorie ${g.nom}`}
                          className="h-5 w-5 accent-brownred"
                        />
                        <span className="font-serif text-[17px] leading-tight text-coffee">
                          {g.nom}
                        </span>
                        <span className="text-[11px] text-taupe">
                          (toute la catégorie)
                        </span>
                      </label>
                      <div className="mt-1 flex flex-col pl-8">
                        {g.soins.map((s) => (
                          <label
                            key={s.id}
                            className="flex min-h-[40px] items-center gap-3"
                          >
                            <input
                              type="checkbox"
                              checked={form.prestationIds.includes(s.id)}
                              onChange={(e) =>
                                basculerSoin(s.id, e.target.checked)
                              }
                              className="h-5 w-5 accent-brownred"
                            />
                            <span className="text-[13.5px] leading-[1.4] text-coffee">
                              {s.nom}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          </div>

          {erreur && (
            <div
              role="alert"
              className="mt-3.5 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred"
            >
              {erreur}
            </div>
          )}

          <div className="mt-[22px] flex gap-2.5">
            <button
              type="button"
              disabled={envoi}
              onClick={enregistrer}
              className={BOUTON_PRINCIPAL}
            >
              {envoi ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button
              type="button"
              onClick={() => setForm(null)}
              className={BOUTON_SECONDAIRE}
            >
              Annuler
            </button>
          </div>
        </Modal>
      )}

      {aTerminer && (
        <Modal onClose={() => setATerminer(null)} maxWidth="420px">
          <div className="font-serif text-2xl">
            Terminer « {aTerminer.nom} » ?
          </div>
          <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">
            La promotion s&apos;arrête ce soir : la fin passe à
            aujourd&apos;hui, jour inclus. Les réservations et cartes déjà
            prises gardent leur prix.
          </p>
          {erreur && (
            <div
              role="alert"
              className="mt-3.5 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred"
            >
              {erreur}
            </div>
          )}
          <div className="mt-[22px] flex gap-2.5">
            <button
              type="button"
              disabled={envoi}
              onClick={confirmerTerminer}
              className={BOUTON_PRINCIPAL}
            >
              Terminer maintenant
            </button>
            <button
              type="button"
              onClick={() => setATerminer(null)}
              className={BOUTON_SECONDAIRE}
            >
              Retour
            </button>
          </div>
        </Modal>
      )}

      {aSupprimer && (
        <Modal onClose={() => setASupprimer(null)} maxWidth="420px">
          <div className="font-serif text-2xl">
            Supprimer « {aSupprimer.nom} » ?
          </div>
          <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">
            La promotion disparaît, et les prix reviennent au tarif normal
            pendant sa période.
          </p>
          {erreur && (
            <div
              role="alert"
              className="mt-3.5 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred"
            >
              {erreur}
            </div>
          )}
          <div className="mt-[22px] flex gap-2.5">
            <button
              type="button"
              disabled={envoi}
              onClick={confirmerSuppression}
              className="min-h-[48px] flex-1 rounded-full bg-brownred text-[10.5px] font-bold tracking-[0.14em] text-ivory uppercase disabled:opacity-60"
            >
              Supprimer
            </button>
            <button
              type="button"
              onClick={() => setASupprimer(null)}
              className={BOUTON_SECONDAIRE}
            >
              Retour
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Champ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        {label}
      </span>
      {children}
    </label>
  );
}
