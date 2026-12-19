"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Categorie, Prestation } from "@/lib/data/prestations";
import {
  grouperParCategorie,
  prixAffichePrestation,
  prixAfficheTarif,
} from "@/lib/catalogue";
import {
  finOuverture,
  joursDuMois,
  jourLabel,
  MOIS_LONGS,
  moisOuverts,
  toISODate,
} from "@/lib/calendrier";
import {
  getCreneauxDisponibles,
  creerReservation,
} from "@/lib/actions/reservations-publiques";
import type { Slot } from "@/lib/creneaux";
import { emailValide } from "@/lib/validation";
import { libelleSoin, prixLabel } from "@/lib/format";
import { PastillePromotion, Prix } from "@/components/Prix";
import ChampCodePromo from "@/components/ChampCodePromo";
import { verifierCodePromo } from "@/lib/actions/codes-promo";
import type { VerificationCode } from "@/lib/promotion/code";
import ChampsQuestionnaire from "@/components/ChampsQuestionnaire";
import {
  QUESTIONNAIRE_A_RECHARGER,
  questionnaireComplet,
  reponsesAEnvoyer,
  type Reponses,
} from "@/lib/questionnaire";

const STEP_LABELS = ["Le soin", "Le créneau", "Vos coordonnées", "Confirmé"];

export default function ReservationFlow({
  categories,
  prestations,
  joursOuverts,
  ouvertureMois,
  joursBloques,
  soinInitialId,
  codeInitial,
  carteCadeau = false,
}: {
  categories: Categorie[];
  prestations: Prestation[];
  joursOuverts: number[];
  // Ouverture du calendrier, en mois (Réglages de la praticienne).
  ouvertureMois: number;
  // Dates ISO bloquées sur la journée entière (Indisponibilités).
  joursBloques: string[];
  // Achat de carte cadeau en ligne ouvert (venteEnLigneOuverte) : affiche les
  // invitations à offrir un soin.
  carteCadeau?: boolean;
  // Soin présélectionné depuis une carte (?soin=<id>). Inconnu ou inactif :
  // ignoré, le tunnel démarre normalement à l'étape 1.
  soinInitialId?: string;
  // Code promo du lien partagé (?code=NOEL20), appliqué en arrivant aux
  // coordonnées (ADR-0016).
  codeInitial?: string;
}) {
  const soinInitial = prestations.find((p) => p.id === soinInitialId);
  // Soin simple : directement au créneau. À variantes : l'étape 1 affiche le
  // choix d'option du soin.
  const [step, setStep] = useState(
    soinInitial && soinInitial.variantes.length === 0 ? 2 : 1,
  );
  const [soinId, setSoinId] = useState<string | null>(soinInitial?.id ?? null);
  // Choix obligatoire pour une Prestation à variantes (voir CONTEXT.md : Variante).
  const [varianteId, setVarianteId] = useState<string | null>(null);
  const [moisIdx, setMoisIdx] = useState(0);
  const [jourTs, setJourTs] = useState<number | null>(null);
  const [heure, setHeure] = useState<string | null>(null);
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [tel, setTel] = useState("");
  const [rgpd, setRgpd] = useState(false);
  // Questionnaire du soin (ADR-0014), par id de question.
  const [reponses, setReponses] = useState<Reponses>({});
  // Cartes dont le détail (description, options, public) est déplié.
  const [detailsOuverts, setDetailsOuverts] = useState<Set<string>>(new Set());

  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [code, setCode] = useState(codeInitial ?? "");
  // Résultat de la vérification, pour le soin (et la Variante) vérifié.
  const [verification, setVerification] = useState<{ pour: string; resultat: VerificationCode } | null>(null);
  const [codeEnCours, setCodeEnCours] = useState(false);
  // Invitation calendrier de la Réservation confirmée (« Ajouter à mon agenda »).
  const [ics, setIcs] = useState<string | null>(null);

  // À chaque changement d'étape, le nouveau contenu remplace l'ancien en haut
  // du tunnel : sur mobile, on était resté en bas (bouton « Continuer »).
  // On remonte au début de l'étape et on y place le focus (le champ Nom pour
  // les coordonnées). Pas au premier affichage de la page.
  const etapeRef = useRef<HTMLDivElement>(null);
  const nomRef = useRef<HTMLInputElement>(null);
  const premierRendu = useRef(true);
  useEffect(() => {
    if (premierRendu.current) {
      premierRendu.current = false;
      return;
    }
    const reduit = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    etapeRef.current?.scrollIntoView({
      behavior: reduit ? "auto" : "smooth",
      block: "start",
    });
    const cible = step === 3 ? nomRef.current : etapeRef.current;
    cible?.focus({ preventScroll: true });
  }, [step]);

  const lienAgenda = useMemo(
    () =>
      ics
        ? `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`
        : null,
    [ics],
  );

  const soin = soinId ? prestations.find((p) => p.id === soinId) : undefined;
  const variante = soin?.variantes.find((v) => v.id === varianteId);
  // Durée, prix et nom effectivement réservés : ceux de la Variante choisie,
  // sinon ceux de la Prestation simple.
  const soinNom = soin ? libelleSoin(soin.nom, variante?.nom) : "";
  // Un code vérifié ne vaut que pour le soin et la Variante vérifiés.
  const cleSoin = `${soinId ?? ""}|${varianteId ?? ""}`;
  const verifCourante = verification?.pour === cleSoin ? verification.resultat : null;
  const codeApplique = verifCourante?.ok ? verifCourante : null;
  // Prix du jour : réduit et prix initial barré pendant une Promotion, ou
  // avec le code promo appliqué.
  const soinMeta = soin ? (
    <>
      {variante?.duree ?? soin.duree} ·{" "}
      <Prix
        prix={
          codeApplique
            ? {
                prefixe: null,
                prix: prixLabel(codeApplique.prixCentimes),
                prixInitial: prixLabel(codeApplique.prixInitialCentimes),
              }
            : variante
              ? prixAfficheTarif(variante.prixCentimes, soin.promotion, prixLabel)
              : prixAffichePrestation(soin, soin.promotion, prixLabel)
        }
      />
    </>
  ) : null;

  async function appliquerCode(valeur = code) {
    if (!soinId || !valeur.trim()) return;
    const pour = cleSoin;
    setCodeEnCours(true);
    const resultat = await verifierCodePromo({
      prestationId: soinId,
      varianteId,
      code: valeur,
      email: email.trim() || undefined,
      telephone: tel.trim() || undefined,
    });
    setCodeEnCours(false);
    setVerification({ pour, resultat });
  }

  function retirerCode() {
    setCode("");
    setVerification(null);
  }
  const choixVarianteEnCours = !!soin && soin.variantes.length > 0 && !variante;
  const groupes = grouperParCategorie(categories, prestations, {
    masquerVides: true,
  });
  const fin = useMemo(() => finOuverture(ouvertureMois), [ouvertureMois]);
  const mois = useMemo(() => moisOuverts(fin), [fin]);
  const moisChoisi = mois[Math.min(moisIdx, mois.length - 1)];
  const jours = useMemo(
    () =>
      joursDuMois(moisChoisi.annee, moisChoisi.mois, {
        joursOuvertsSemaine: joursOuverts,
        joursBloques: new Set(joursBloques),
        fin,
      }),
    [moisChoisi, joursOuverts, joursBloques, fin],
  );
  // Grille commençant le lundi : cases vides avant le 1er du mois.
  const decalage = jours.length ? (jours[0].date.getDay() + 6) % 7 : 0;
  const jourDate = useMemo(() => (jourTs ? new Date(jourTs) : null), [jourTs]);

  useEffect(() => {
    if (!jourDate || !soinId || choixVarianteEnCours) return;
    let annule = false;
    // Fetch-on-param-change (cf. react.dev/learn/you-might-not-need-an-effect
    // #fetching-data) : le drapeau de chargement est bien synchronisé sur un
    // système externe (la requête réseau), pas dérivé d'un autre état React.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSlotsLoading(true);
    getCreneauxDisponibles(soinId, toISODate(jourDate), varianteId ?? undefined)
      .then((s) => {
        if (!annule) setSlots(s);
      })
      .finally(() => {
        if (!annule) setSlotsLoading(false);
      });
    return () => {
      annule = true;
    };
  }, [jourDate, soinId, varianteId, choixVarianteEnCours]);

  const step2Ok = !!(jourTs && heure);
  const emailTouche = email.trim().length > 0;
  const emailInvalide = emailTouche && !emailValide(email);
  const questions = soin?.questions ?? [];
  const step3Ok = !!(
    nom.trim() &&
    email.trim() &&
    emailValide(email) &&
    rgpd &&
    questionnaireComplet(questions, reponses)
  );

  function basculerDetail(id: string) {
    setDetailsOuverts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function reset() {
    setStep(1);
    setSoinId(null);
    setVarianteId(null);
    setJourTs(null);
    setHeure(null);
    setNom("");
    setEmail("");
    setTel("");
    setRgpd(false);
    setReponses({});
    setErreur(null);
    setIcs(null);
    setCode("");
    setVerification(null);
  }

  async function confirmer() {
    if (
      !soinId ||
      choixVarianteEnCours ||
      !jourDate ||
      !heure ||
      !emailValide(email)
    )
      return;
    setEnvoi(true);
    setErreur(null);
    const resultat = await creerReservation({
      prestationId: soinId,
      varianteId: varianteId ?? undefined,
      jour: toISODate(jourDate),
      heure,
      nom,
      email,
      telephone: tel,
      // Seulement les questions de ce soin : un autre soin a pu être regardé avant.
      reponses: reponsesAEnvoyer(
        Object.fromEntries(
          questions
            .filter((q) => q.id in reponses)
            .map((q) => [q.id, reponses[q.id]]),
        ),
      ),
      code: codeApplique?.code,
    });
    setEnvoi(false);

    if (resultat.ok) {
      setIcs(resultat.ics);
      setStep(4);
      return;
    }

    if (resultat.conflit) {
      setErreur(
        "Ce créneau vient d'être réservé. Choisissez-en un autre parmi les créneaux à jour ci-dessous.",
      );
      setHeure(null);
      setStep(2);
      setSlotsLoading(true);
      getCreneauxDisponibles(
        soinId,
        toISODate(jourDate),
        varianteId ?? undefined,
      )
        .then(setSlots)
        .finally(() => setSlotsLoading(false));
    } else if (resultat.codeRefuse) {
      // Refusé à la création (ex. déjà utilisé avec cet email) : le code est
      // retiré, la cliente peut confirmer sans.
      setVerification({ pour: cleSoin, resultat: { ok: false, refus: null, message: resultat.erreur } });
      setErreur(`${resultat.erreur} Vous pouvez confirmer sans le code.`);
    } else if (resultat.erreur === QUESTIONNAIRE_A_RECHARGER) {
      setErreur(QUESTIONNAIRE_A_RECHARGER);
    } else {
      setErreur(
        "Votre réservation n'a pas pu être enregistrée. Réessayez dans un instant.",
      );
    }
  }

  return (
    <div className="px-5 py-[30px] md:px-12 md:py-[58px]">
      <div className="mt-6 flex gap-1.5 md:mt-9 md:gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`h-[3px] flex-1 rounded-full ${i < step ? "bg-brownred" : "bg-coffee/10"}`}
          />
        ))}
      </div>
      <div className="mt-2.5 flex justify-between font-sans text-[8.5px] font-bold tracking-[0.14em] text-taupe uppercase md:mt-3 md:text-[9.5px] md:tracking-[0.18em]">
        {STEP_LABELS.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      <div className="mt-6 md:mt-9">
        {/* scroll-mt : sous l'en-tête collant du site. */}
        <div ref={etapeRef} tabIndex={-1} className="scroll-mt-24 outline-none">
          {step === 1 && soin && choixVarianteEnCours && (
            <div>
              <button
                type="button"
                onClick={() => setSoinId(null)}
                className="font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase transition-colors duration-200 hover:text-coffee md:text-[11px]"
              >
                ← Changer de soin
              </button>
              <h2 className="mt-3.5 font-serif text-[28px] font-normal md:mt-4 md:text-[38px]">
                {soin.nom}
              </h2>
              <div className="lg:mt-2 lg:grid lg:grid-cols-2 lg:items-start lg:gap-12">
                <div>
                  <PastillePromotion
                    promotion={soin.promotion}
                    className="mt-2.5"
                  />
                  <div className="max-w-[560px]">
                    <DetailPrestation prestation={soin} avecVariantes={false} />
                  </div>
                  <p className="mt-4 max-w-[560px] text-[13.5px] leading-[1.6] text-clay md:mt-5 md:text-[14.5px] md:leading-[1.7]">
                    Choisissez votre option : la durée et le prix en dépendent.
                  </p>
                </div>
                <div className="mt-[22px] grid grid-cols-1 gap-[11px] md:mt-[26px] md:grid-cols-2 md:gap-3.5 lg:mt-0">
                  {soin.variantes.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setVarianteId(v.id);
                        setHeure(null);
                        setStep(2);
                      }}
                      className="block w-full rounded-[22px] border-2 border-transparent bg-white p-[18px] text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-brownred/25 hover:bg-cottonrose/25 hover:shadow-[0_10px_24px_-14px_rgba(32,10,9,0.35)] md:p-5"
                    >
                      <div className="font-serif text-xl font-medium leading-[1.2] md:text-[22px]">
                        {v.nom}
                      </div>
                      <div className="mt-[7px] flex items-center gap-2 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase">
                        <span>{v.duree}</span>
                        <span className="h-[3px] w-[3px] rounded-full bg-sunflower" />
                        <Prix
                          prix={prixAfficheTarif(
                            v.prixCentimes,
                            soin.promotion,
                            prixLabel,
                          )}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 1 && !choixVarianteEnCours && (
            <div>
              <h2 className="font-serif text-[28px] font-normal md:text-[38px]">
                Quel soin souhaitez-vous ?
              </h2>
              <p className="mt-3 max-w-[560px] rounded-2xl bg-cottonrose/30 px-4 py-3 text-[13.5px] leading-[1.6] text-coffee md:mt-4 md:text-[14.5px]">
                {carteCadeau ? (
                  <>
                    <span className="font-bold">
                      Vous souhaitez l&apos;offrir ?
                    </span>{" "}
                    <Link
                      href="/carte-cadeau"
                      className="font-bold text-brownred underline underline-offset-2 transition-colors duration-200 hover:text-coffee"
                    >
                      Offrez une carte cadeau →
                    </Link>
                  </>
                ) : (
                  <>
                    <span className="font-bold">
                      Vous avez une carte cadeau ?
                    </span>{" "}
                    Appelez-moi directement au{" "}
                    <a
                      href="tel:+33665139569"
                      className="font-bold whitespace-nowrap underline"
                    >
                      06 65 13 95 69
                    </a>{" "}
                    pour réserver votre soin offert.
                  </>
                )}
              </p>
              {groupes.map(({ categorie, prestations: soins }) => (
                <div key={categorie.id} className="mt-[22px] md:mt-[26px]">
                  {groupes.length > 1 && (
                    <h3 className="mb-3 font-sans text-[10.5px] font-bold tracking-[0.18em] text-brownred uppercase">
                      {categorie.nom}
                    </h3>
                  )}
                  <div className="grid grid-cols-1 gap-[11px] md:grid-cols-2 md:gap-3.5 lg:grid-cols-3">
                    {soins.map((p) => {
                      const active = soinId === p.id;
                      const detailOuvert = detailsOuverts.has(p.id);
                      return (
                        <div
                          key={p.id}
                          className={`rounded-[22px] border-2 transition-all duration-200 ${
                            active
                              ? "border-brownred bg-cottonrose"
                              : "border-transparent bg-white hover:-translate-y-0.5 hover:border-brownred/25 hover:bg-cottonrose/25 hover:shadow-[0_10px_24px_-14px_rgba(32,10,9,0.35)]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSoinId(p.id);
                              setVarianteId(null);
                              setHeure(null);
                              // Une Prestation à variantes reste à l'étape 1 : la
                              // durée dépend de la Variante, donc du calendrier.
                              if (p.variantes.length === 0) setStep(2);
                            }}
                            className="block w-full rounded-[20px] p-[18px] pb-3 text-left md:p-5 md:pb-3"
                          >
                            <div className="font-serif text-xl font-medium leading-[1.2] md:text-[22px]">
                              {p.nom}
                            </div>
                            <div className="mt-[7px] flex items-center gap-2 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase">
                              <span>{p.duree}</span>
                              <span className="h-[3px] w-[3px] rounded-full bg-sunflower" />
                              <Prix
                                prix={prixAffichePrestation(
                                  p,
                                  p.promotion,
                                  prixLabel,
                                )}
                              />
                            </div>
                            <PastillePromotion
                              promotion={p.promotion}
                              className="mt-2"
                            />
                            <div className="mt-2 text-[12.5px] text-clay md:mt-2.5 md:text-[13px]">
                              {p.accroche}
                            </div>
                          </button>
                          {/* Bouton séparé : déplier le détail ne sélectionne pas le soin. */}
                          <div className="px-[18px] pb-4 md:px-5 md:pb-[18px]">
                            <button
                              type="button"
                              aria-expanded={detailOuvert}
                              aria-controls={`detail-${p.id}`}
                              onClick={() => basculerDetail(p.id)}
                              className="font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase transition-colors duration-200 hover:text-coffee"
                            >
                              {detailOuvert
                                ? "Masquer le détail ↑"
                                : "Voir le détail ↓"}
                            </button>
                            {detailOuvert && (
                              <div id={`detail-${p.id}`}>
                                <DetailPrestation prestation={p} />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {step === 2 && soin && !choixVarianteEnCours && (
            <div>
              <button
                type="button"
                onClick={() => {
                  // Avec variantes, revenir à l'étape 1 rouvre le choix d'option.
                  setVarianteId(null);
                  setStep(1);
                }}
                className="font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase transition-colors duration-200 hover:text-coffee md:text-[11px]"
              >
                ← Changer de soin
              </button>
              <h2 className="mt-3.5 font-serif text-[28px] font-normal md:mt-4 md:text-[38px]">
                Choisissez votre créneau
              </h2>

              {erreur && (
                <div className="mt-4 rounded-2xl border border-brownred/20 bg-cottonrose/30 px-4 py-3 text-[12.5px] leading-[1.6] text-[#5c1a18]">
                  {erreur}
                </div>
              )}

              <div className="mt-5 md:mt-[26px] md:grid md:grid-cols-2 md:items-start md:gap-x-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_340px] lg:gap-x-12">
                <div>
                  <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:px-0">
                    {mois.map((m, i) => {
                      const active = m === moisChoisi;
                      return (
                        <button
                          key={`${m.annee}-${m.mois}`}
                          type="button"
                          aria-pressed={active}
                          aria-label={`${MOIS_LONGS[m.mois]} ${m.annee}`}
                          onClick={() => {
                            setMoisIdx(i);
                            setJourTs(null);
                            setHeure(null);
                            setErreur(null);
                          }}
                          className={`flex min-w-[64px] shrink-0 flex-col items-center rounded-2xl border px-3.5 py-2 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brownred ${
                            active
                              ? "border-coffee bg-coffee text-ivory"
                              : "border-coffee/[.18] bg-white text-coffee hover:border-coffee/40"
                          }`}
                        >
                          <span className="text-[11px] font-bold tracking-[0.12em] uppercase">
                            {m.label}
                          </span>
                          <span className="text-[10px] tabular-nums opacity-60">
                            {m.annee}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div
                    aria-hidden="true"
                    className="mt-5 grid grid-cols-7 gap-1.5 text-center text-[9.5px] font-bold tracking-[0.1em] text-taupe uppercase"
                  >
                    {["L", "M", "M", "J", "V", "S", "D"].map((l, i) => (
                      <div key={i} className="pb-1">
                        {l}
                      </div>
                    ))}
                  </div>
                  <div data-scroll className="grid grid-cols-7 gap-1.5">
                    {Array.from({ length: decalage }, (_, i) => (
                      <div key={`vide-${i}`} />
                    ))}
                    {jours.map((j) => {
                      const active = jourTs === j.date.getTime();
                      return (
                        <button
                          key={j.date.getTime()}
                          type="button"
                          disabled={!j.reservable}
                          aria-pressed={active}
                          aria-label={jourLabel(j.date)}
                          onClick={() => {
                            setJourTs(j.date.getTime());
                            setHeure(null);
                            setErreur(null);
                          }}
                          className={`aspect-square max-h-[60px] w-full rounded-xl border-2 font-serif text-[17px] transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brownred ${
                            active
                              ? "border-coffee bg-coffee text-ivory"
                              : j.reservable
                                ? "border-coffee/10 bg-white hover:-translate-y-0.5 hover:border-coffee/30"
                                : "cursor-default border-transparent text-[#b3a294]"
                          }`}
                        >
                          {j.num}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-7 md:mt-0">
                  {jourDate ? (
                    <>
                      <h3 className="font-serif text-[21px] font-normal md:text-2xl">
                        {jourLabel(jourDate)}
                      </h3>
                      {slotsLoading ? (
                        <p className="mt-3 text-[12.5px] text-taupe">
                          Chargement des créneaux…
                        </p>
                      ) : slots.length === 0 ? (
                        <p className="mt-3 text-[12.5px] text-taupe">
                          Aucun créneau disponible ce jour-là.
                        </p>
                      ) : !slots.some((s) => s.libre) ? (
                        <p className="mt-3 text-[12.5px] text-taupe">
                          Complet ce jour-là. Choisissez un autre jour.
                        </p>
                      ) : (
                        <div className="mt-3.5 grid grid-cols-3 gap-2.5">
                          {slots
                            .filter((s) => s.libre)
                            .map((s) => {
                              const active = heure === s.heure;
                              return (
                                <button
                                  key={s.heure}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => setHeure(s.heure)}
                                  className={`rounded-2xl border-2 py-3 font-sans text-[13px] tracking-[0.04em] tabular-nums transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brownred ${
                                    active
                                      ? "border-brownred bg-brownred font-bold text-ivory"
                                      : "border-coffee/10 bg-white font-bold hover:-translate-y-0.5 hover:border-brownred/35 hover:bg-cottonrose/20"
                                  }`}
                                >
                                  {s.heure}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="rounded-2xl border-2 border-dashed border-coffee/[.12] px-5 py-6 text-[13px] leading-[1.6] text-taupe md:py-10 md:text-center">
                      Choisissez un jour pour voir les horaires disponibles.
                    </p>
                  )}
                </div>

                <div className="md:col-span-2 lg:sticky lg:top-24 lg:col-span-1">
                  <SummaryCard
                    soinNom={soinNom}
                    soinMeta={soinMeta}
                    jourTexte={
                      jourDate ? jourLabel(jourDate) : "Créneau à choisir"
                    }
                    heure={heure}
                    className="mt-8 lg:mt-0"
                  >
                    <button
                      type="button"
                      disabled={!step2Ok}
                      onClick={() => {
                        if (!step2Ok) return;
                        setStep(3);
                        // Lien partagé : le code s'applique en arrivant ici.
                        if (code.trim() && !verifCourante) void appliquerCode();
                      }}
                      className={`w-full rounded-full py-4 font-sans text-[13px] font-bold tracking-[0.06em] transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brownred ${
                        step2Ok
                          ? "bg-coffee text-ivory hover:brightness-110 hover:shadow-[0_10px_24px_-12px_rgba(32,10,9,0.55)] active:scale-[0.98]"
                          : "cursor-not-allowed bg-coffee/10 text-taupe"
                      }`}
                    >
                      Continuer
                    </button>
                  </SummaryCard>
                </div>
              </div>
            </div>
          )}

          {step === 3 && soin && (
            <div>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase transition-colors duration-200 hover:text-coffee md:text-[11px]"
              >
                ← Changer de créneau
              </button>
              <h2 className="mt-3.5 font-serif text-[28px] font-normal md:mt-4 md:text-[38px]">
                Vos coordonnées
              </h2>

              {erreur && (
                <div className="mt-4 rounded-2xl border border-brownred/20 bg-cottonrose/30 px-4 py-3 text-[12.5px] leading-[1.6] text-[#5c1a18]">
                  {erreur}
                </div>
              )}

              <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-x-16">
                <div className="max-w-[720px]">
                  <div className="mt-5 flex flex-col gap-3 md:mt-[26px] md:grid md:grid-cols-2 md:gap-3.5">
                    <label className="block">
                      <span className="block font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
                        Prénom et nom
                      </span>
                      <input
                        type="text"
                        ref={nomRef}
                        value={nom}
                        onChange={(e) => setNom(e.target.value)}
                        placeholder="Awa Diallo"
                        className="mt-1.5 w-full rounded-2xl border-[1.5px] border-coffee/[.14] bg-white px-3.5 py-3.5 font-sans text-[15px] text-coffee transition-colors duration-200 focus:border-brownred/50 focus:outline-none md:mt-2"
                      />
                    </label>
                    <label className="block">
                      <span className="block font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
                        E-mail
                      </span>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="awa@exemple.fr"
                        aria-invalid={emailInvalide}
                        className={`mt-1.5 w-full rounded-2xl border-[1.5px] bg-white px-3.5 py-3.5 font-sans text-[15px] text-coffee transition-colors duration-200 focus:outline-none md:mt-2 ${
                          emailInvalide
                            ? "border-brownred/60 focus:border-brownred"
                            : "border-coffee/[.14] focus:border-brownred/50"
                        }`}
                      />
                      {emailInvalide && (
                        <span className="mt-1.5 block text-[11.5px] text-brownred">
                          Cet email ne semble pas valide.
                        </span>
                      )}
                    </label>
                    <label className="block md:col-span-2">
                      <span className="block font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
                        Téléphone{" "}
                        <span className="font-normal tracking-normal normal-case">
                          (facultatif)
                        </span>
                      </span>
                      <input
                        type="tel"
                        value={tel}
                        onChange={(e) => setTel(e.target.value)}
                        placeholder="06 12 34 56 78"
                        className="mt-1.5 w-full rounded-2xl border-[1.5px] border-coffee/[.14] bg-white px-3.5 py-3.5 font-sans text-[15px] text-coffee transition-colors duration-200 focus:border-brownred/50 focus:outline-none md:mt-2"
                      />
                    </label>
                  </div>

                  <ChampCodePromo
                    code={code}
                    onCode={(c) => {
                      setCode(c);
                      if (verifCourante && !verifCourante.ok) setVerification(null);
                    }}
                    applique={codeApplique}
                    message={verifCourante && !verifCourante.ok ? verifCourante.message : null}
                    enCours={codeEnCours}
                    onAppliquer={() => void appliquerCode()}
                    onRetirer={retirerCode}
                    className="mt-4 md:mt-5 md:max-w-[560px]"
                  />

                  {questions.length > 0 && (
                    <section
                      aria-labelledby="titre-questionnaire"
                      className="mt-6 md:mt-8 md:max-w-[560px]"
                    >
                      <h3
                        id="titre-questionnaire"
                        className="font-serif text-[22px] font-normal md:text-[26px]"
                      >
                        Quelques questions
                      </h3>
                      <div className="mt-3">
                        <ChampsQuestionnaire
                          questions={questions}
                          reponses={reponses}
                          onChange={setReponses}
                          contexte="site"
                        />
                      </div>
                    </section>
                  )}

                  <div className="mt-[18px] flex items-start gap-2.5 md:mt-[22px] md:max-w-[560px] md:gap-3">
                    <button
                      type="button"
                      aria-pressed={rgpd}
                      onClick={() => setRgpd((v) => !v)}
                      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md border-[1.5px] border-coffee/25 text-[13px] font-black leading-none transition-all duration-150 active:scale-90 ${
                        rgpd
                          ? "bg-brownred text-ivory"
                          : "bg-white hover:border-coffee/45"
                      }`}
                    >
                      {rgpd ? "✓" : ""}
                    </button>
                    <span className="text-xs leading-[1.55] text-clay md:text-[13px] md:leading-[1.6]">
                      J&apos;accepte que ces informations soient utilisées
                      uniquement pour gérer mon rendez-vous.
                    </span>
                  </div>

                  <p className="mt-3.5 text-center text-[11.5px] leading-[1.6] text-taupe md:hidden">
                    Annulation libre jusqu&apos;à 24 h avant. Aucune information
                    de santé n&apos;est demandée : on en parle de vive voix au
                    début du soin.
                  </p>
                </div>

                <div className="lg:sticky lg:top-24 lg:mt-[26px]">
                  <SummaryCard
                    soinNom={soinNom}
                    soinMeta={soinMeta}
                    jourTexte={jourDate ? jourLabel(jourDate) : ""}
                    heure={heure}
                    className="mt-6 md:mt-8 lg:mt-0"
                  >
                    <button
                      type="button"
                      disabled={!step3Ok || envoi}
                      onClick={confirmer}
                      className={`w-full rounded-full py-4 font-sans text-sm font-bold tracking-[0.04em] transition-all duration-200 ${
                        step3Ok && !envoi
                          ? "bg-brownred text-ivory hover:brightness-110 hover:shadow-[0_10px_24px_-12px_rgba(153,38,43,0.55)] active:scale-[0.98]"
                          : "cursor-not-allowed bg-coffee/10 text-taupe"
                      }`}
                    >
                      {envoi ? "Envoi…" : "Confirmer ma réservation"}
                    </button>
                    <p className="mt-3.5 hidden text-[12.5px] leading-[1.7] text-taupe md:block">
                      Annulation libre jusqu&apos;à 24 h avant le rendez-vous.
                      Aucune information de santé n&apos;est demandée en ligne :
                      on en parle de vive voix au début du soin.
                    </p>
                  </SummaryCard>
                </div>
              </div>
            </div>
          )}

          {step === 4 && soin && (
            <div className="text-center md:max-w-[680px] md:text-left">
              <h2 className="font-serif text-[30px] font-normal md:text-[44px]">
                C&apos;est réservé.
              </h2>
              <p className="mt-2.5 text-sm leading-[1.65] text-clay md:mt-3.5 md:max-w-[520px] md:text-base md:leading-[1.75]">
                {nom.trim()
                  ? `À très vite, ${nom.trim().split(" ")[0]} !`
                  : "À très vite !"}{" "}
                Vous recevez la confirmation par e-mail, puis un rappel deux
                jours avant le rendez-vous.
              </p>

              <div className="mt-[22px] rounded-3xl bg-white p-[22px] text-left md:mt-[30px] md:rounded-[24px]">
                <div className="font-serif text-xl md:text-[21px]">
                  {soinNom}
                </div>
                <div className="mt-1.5 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase">
                  {soinMeta}
                </div>
                <div className="mt-3.5 border-t border-coffee/10 pt-3.5 text-sm">
                  {jourDate ? jourLabel(jourDate) : ""} à {heure}
                </div>
                <div className="mt-1.5 text-[12.5px] leading-[1.6] text-clay">
                  20 rue de la Préfecture, 49100 Angers
                </div>
              </div>

              <div className="mt-[18px] flex flex-col gap-2.5 md:flex-row">
                {lienAgenda && (
                  <a
                    href={lienAgenda}
                    download="rendez-vous-stigey.ics"
                    className="rounded-full bg-coffee px-8 py-4 text-center font-sans text-xs font-bold tracking-[0.12em] text-ivory uppercase transition-all duration-200 hover:brightness-110 active:scale-[0.98] md:px-8 md:py-4"
                  >
                    Ajouter à mon agenda
                  </a>
                )}
                <Link
                  href="/"
                  className="rounded-full border border-coffee/25 px-7 py-3.5 text-center font-sans text-[11px] font-bold tracking-[0.14em] text-coffee uppercase transition-colors duration-200 hover:border-coffee/50 hover:bg-coffee/5"
                >
                  Retour à l&apos;accueil
                </Link>
              </div>
              <button
                type="button"
                onClick={reset}
                className="mt-3.5 font-sans text-[11.5px] text-taupe underline transition-colors duration-200 hover:text-coffee"
              >
                Réserver un autre soin
              </button>

              {carteCadeau && (
                <div className="mt-[22px] rounded-3xl bg-white p-[22px] text-left md:mt-[30px] md:rounded-[24px]">
                  <div className="font-serif text-xl md:text-[21px]">
                    Faites plaisir à un proche
                  </div>
                  <p className="mt-1.5 text-[13.5px] leading-[1.6] text-clay">
                    Offrez ce soin en carte cadeau : vous la recevez par e-mail,
                    prête à offrir.
                  </p>
                  <Link
                    href={
                      soin.offrable
                        ? `/carte-cadeau?prestation=${soin.id}`
                        : "/carte-cadeau"
                    }
                    className="mt-3.5 inline-block rounded-full border border-coffee/25 px-7 py-3.5 text-center font-sans text-[11px] font-bold tracking-[0.14em] text-coffee uppercase transition-colors duration-200 hover:border-coffee/50 hover:bg-coffee/5"
                  >
                    {soin.offrable
                      ? "Offrir ce soin"
                      : "Offrir une carte cadeau"}
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DetailPrestation({
  prestation: p,
  avecVariantes = true,
}: {
  prestation: Prestation;
  avecVariantes?: boolean;
}) {
  return (
    <div className="mt-3 text-[12.5px] leading-[1.65] text-clay md:text-[13px]">
      <p className="md:hidden">{p.descriptionMobile ?? p.description}</p>
      <p className="hidden md:block">{p.description}</p>
      {avecVariantes && p.variantes.length > 0 && (
        <ul
          aria-label={`Options de ${p.nom}`}
          className="mt-3 flex flex-col gap-1"
        >
          {p.variantes.map((v) => (
            <li key={v.id} className="flex justify-between gap-3">
              <span>{v.nom}</span>
              <span className="whitespace-nowrap">
                {v.duree} ·{" "}
                <Prix
                  prix={prixAfficheTarif(
                    v.prixCentimes,
                    p.promotion,
                    prixLabel,
                  )}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 border-t border-coffee/[.12] pt-3">
        <b className="text-coffee">Pour qui</b> · {p.cible}
      </div>
    </div>
  );
}

function SummaryCard({
  soinNom,
  soinMeta,
  jourTexte,
  heure,
  children,
  className = "mt-6 md:mt-8",
}: {
  soinNom: string;
  soinMeta: React.ReactNode;
  jourTexte: string;
  heure: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <aside
      className={`${className} rounded-3xl bg-white p-5 md:rounded-[30px] md:p-[30px]`}
    >
      <div className="font-sans text-[10px] font-bold tracking-[0.2em] text-brownred uppercase">
        Votre rendez-vous
      </div>
      <div className="mt-2.5 font-serif text-xl leading-[1.2] md:mt-3.5 md:text-[26px]">
        {soinNom}
      </div>
      <div className="mt-1.5 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase md:mt-2">
        {soinMeta}
      </div>
      <div className="mt-3.5 border-t border-coffee/10 pt-3.5 md:mt-[18px] md:pt-4">
        <div className="font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
          Créneau
        </div>
        <div className="mt-1.5 text-sm leading-[1.5] md:mt-2 md:text-[15px]">
          {jourTexte} {heure ?? ""}
        </div>
      </div>
      <div className="mt-3.5 border-t border-coffee/10 pt-3.5 md:mt-[18px] md:pt-4">
        <div className="font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
          Lieu
        </div>
        <div className="mt-1.5 text-[13px] leading-[1.5] text-clay md:mt-2 md:text-sm md:leading-[1.6]">
          20 rue de la Préfecture, 49100 Angers
        </div>
      </div>
      <div className="mt-4 md:mt-6">{children}</div>
      <div className="mt-4 text-[11.5px] leading-[1.6] text-taupe md:mt-[22px]">
        Paiement sur place. Annulation libre jusqu&apos;à 24 h avant.
      </div>
    </aside>
  );
}
