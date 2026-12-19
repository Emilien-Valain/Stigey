"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Categorie, Prestation } from "@/lib/data/prestations";
import {
  grouperParCategorie,
  prixAffichePrestation,
  prixAfficheTarif,
  prixDuJourCentimes,
  tarifDe,
  type PrixAffiche,
} from "@/lib/catalogue";
import { demarrerAchatCarteCadeau } from "@/lib/actions/cartes-cadeaux-publiques";
import { verifierCodePromo } from "@/lib/actions/codes-promo";
import ChampCodePromo from "@/components/ChampCodePromo";
import type { VerificationCode } from "@/lib/promotion/code";
import { emailValide } from "@/lib/validation";
import { dureeLabel, libelleSoin, prixLabel } from "@/lib/format";
import type { PromotionEnCours } from "@/lib/promotion/types";
import { PastillePromotion, Prix } from "@/components/Prix";
import { ecrireBrouillonCarte, lireBrouillonCarte } from "@/lib/carte-cadeau/brouillon";

const TELEPHONE_SALON = "06 65 13 95 69";
const TELEPHONE_SALON_LIEN = "tel:+33665139569";

const LABEL =
  "block font-sans text-[10px] font-bold tracking-[0.16em] text-clay uppercase";
const CHAMP =
  "mt-1.5 w-full rounded-2xl border-[1.5px] bg-white px-3.5 py-3.5 font-sans text-[15px] text-coffee transition-colors duration-200 placeholder:text-latte focus:outline-none md:mt-2";
const ETAPES = ["Le soin", "Vos informations"];
const TITRE_ETAPE = "font-serif text-[28px] font-normal md:text-[38px]";
const LIEN_RETOUR =
  "font-sans text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase transition-colors duration-200 hover:text-coffee md:text-[11px]";
const TITRE_SECTION = "font-serif text-[26px] leading-[1.15] font-normal md:text-[32px]";

// Achat d'une Carte cadeau (ADR-0011), en deux étapes comme la réservation :
// 1. le soin (et son option), 2. les informations et le paiement.
// Le prix affiché n'est qu'indicatif : l'action le relit en base avant de
// créer le paiement.
export default function FormulaireCarteCadeau({
  categories,
  prestations,
  prestationInitialeId,
  rediriger = (url) => window.location.assign(url),
}: {
  categories: Categorie[];
  // Déjà filtrées : seulement les Prestations offrables.
  prestations: Prestation[];
  // ?prestation=<id> : un id inconnu ou non offrable est ignoré.
  prestationInitialeId?: string;
  // Redirection vers la page de paiement Stripe (remplaçable en test).
  rediriger?: (url: string) => void;
}) {
  const initiale = prestations.find((p) => p.id === prestationInitialeId);
  // Soin simple déjà choisi (?prestation) : directement aux informations.
  // À variantes : l'étape 1 n'affiche que le choix d'option.
  const [etape, setEtape] = useState<1 | 2>(initiale && initiale.variantes.length === 0 ? 2 : 1);
  const [prestationId, setPrestationId] = useState<string | null>(initiale?.id ?? null);
  // Choix obligatoire pour une Prestation à variantes (voir CONTEXT.md : Variante).
  const [varianteId, setVarianteId] = useState<string | null>(null);
  const [acheteurNom, setAcheteurNom] = useState("");
  const [acheteurEmail, setAcheteurEmail] = useState("");
  const [acheteurTelephone, setAcheteurTelephone] = useState("");
  const [beneficiaireNom, setBeneficiaireNom] = useState("");
  // « Offert par » suit le nom de l'acheteur tant qu'il n'a pas été modifié.
  const [offertParSaisi, setOffertParSaisi] = useState<string | null>(null);
  const [cgvAcceptees, setCgvAcceptees] = useState(false);
  const [erreurs, setErreurs] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  // Code promo (ADR-0016) : vérifié pour un soin (et une Variante) précis.
  const [code, setCode] = useState("");
  const [verification, setVerification] = useState<{ pour: string; resultat: VerificationCode } | null>(null);
  const [codeEnCours, setCodeEnCours] = useState(false);

  // Brouillon de l'onglet (retour d'annulation Stripe) : relu après le premier
  // rendu, pour que le HTML serveur et le client coïncident.
  const [brouillonLu, setBrouillonLu] = useState(false);
  useEffect(() => {
    const b = lireBrouillonCarte();
    /* eslint-disable react-hooks/set-state-in-effect -- lecture unique de sessionStorage, inaccessible au rendu serveur */
    if (b.acheteurNom !== undefined) setAcheteurNom(b.acheteurNom);
    if (b.acheteurEmail !== undefined) setAcheteurEmail(b.acheteurEmail);
    if (b.acheteurTelephone !== undefined) setAcheteurTelephone(b.acheteurTelephone);
    if (b.beneficiaireNom !== undefined) setBeneficiaireNom(b.beneficiaireNom);
    if (b.offertParSaisi !== undefined) setOffertParSaisi(b.offertParSaisi);
    setBrouillonLu(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => {
    if (!brouillonLu) return;
    ecrireBrouillonCarte({ acheteurNom, acheteurEmail, acheteurTelephone, beneficiaireNom, offertParSaisi });
  }, [brouillonLu, acheteurNom, acheteurEmail, acheteurTelephone, beneficiaireNom, offertParSaisi]);

  // À chaque changement d'étape, on remonte au début du contenu et on y place
  // le focus (comme la réservation). Pas au premier affichage.
  const etapeRef = useRef<HTMLDivElement>(null);
  const premierRendu = useRef(true);
  useEffect(() => {
    if (premierRendu.current) {
      premierRendu.current = false;
      return;
    }
    // matchMedia et scrollIntoView manquent dans jsdom (tests).
    const reduit = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    etapeRef.current?.scrollIntoView?.({ behavior: reduit ? "auto" : "smooth", block: "start" });
    etapeRef.current?.focus({ preventScroll: true });
  }, [etape, prestationId]);

  const offertPar = offertParSaisi ?? acheteurNom;
  const prestation = prestations.find((p) => p.id === prestationId);
  const variante = prestation?.variantes.find((v) => v.id === varianteId);
  const tarif = prestation ? tarifDe(prestation, varianteId) : undefined;
  const cleSoin = `${prestationId ?? ""}|${varianteId ?? ""}`;
  const verifCourante = verification?.pour === cleSoin ? verification.resultat : null;
  const codeApplique = verifCourante?.ok ? verifCourante : null;
  // Prix du jour (réduit pendant une Promotion, ou avec le code) : c'est lui
  // qui sera payé.
  const prixAPayer = codeApplique
    ? codeApplique.prixCentimes
    : tarif
      ? prixDuJourCentimes(tarif.prixCentimes, prestation?.promotion)
      : null;

  async function appliquerCode() {
    if (!prestationId || !code.trim()) return;
    const pour = cleSoin;
    setCodeEnCours(true);
    try {
      const resultat = await verifierCodePromo({
        prestationId,
        varianteId,
        code,
        email: acheteurEmail.trim() || undefined,
        telephone: acheteurTelephone.trim() || undefined,
      });
      setVerification({ pour, resultat });
    } finally {
      setCodeEnCours(false);
    }
  }
  const groupes = grouperParCategorie(categories, prestations, { masquerVides: true });
  const emailInvalide = acheteurEmail.trim().length > 0 && !emailValide(acheteurEmail);

  function problemes(): string[] {
    const liste: string[] = [];
    if (!prestation) liste.push("Choisissez le soin à offrir.");
    else if (!tarif) liste.push(`Choisissez l'option de « ${prestation.nom} ».`);
    if (!acheteurNom.trim()) liste.push("Indiquez votre nom.");
    if (!acheteurEmail.trim()) liste.push("Indiquez votre e-mail : la carte y sera envoyée.");
    else if (!emailValide(acheteurEmail)) liste.push("Votre e-mail ne semble pas valide.");
    if (!beneficiaireNom.trim()) liste.push("Indiquez le nom de la personne à qui vous l'offrez.");
    if (!offertPar.trim()) liste.push("Indiquez le nom à faire figurer après « offert par ».");
    if (!cgvAcceptees) liste.push("Acceptez les conditions de vente des cartes cadeaux.");
    return liste;
  }

  async function payer(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (envoi) return;
    const liste = problemes();
    setErreurs(liste);
    if (liste.length > 0 || !prestation) return;

    setEnvoi(true);
    try {
      const resultat = await demarrerAchatCarteCadeau({
        prestationId: prestation.id,
        varianteId: variante?.id ?? null,
        acheteurNom: acheteurNom.trim(),
        acheteurEmail: acheteurEmail.trim(),
        acheteurTelephone: acheteurTelephone.trim() || null,
        beneficiaireNom: beneficiaireNom.trim(),
        offertPar: offertPar.trim(),
        cgvAcceptees,
        code: codeApplique?.code ?? null,
      });
      if ("url" in resultat) {
        // Le bouton reste en « Redirection… » pendant le chargement de Stripe.
        rediriger(resultat.url);
        return;
      }
      setErreurs([resultat.erreur]);
    } catch {
      setErreurs([
        `Le paiement n'a pas pu démarrer. Réessayez dans un instant, ou appelez le salon au ${TELEPHONE_SALON}.`,
      ]);
    }
    setEnvoi(false);
  }

  function choisirPrestation(p: Prestation) {
    setPrestationId(p.id);
    setVarianteId(null);
    setErreurs([]);
    if (p.variantes.length === 0) setEtape(2);
  }

  function choisirVariante(id: string) {
    setVarianteId(id);
    setErreurs([]);
    setEtape(2);
  }

  function modifierLeSoin() {
    // Avec variantes, revenir à l'étape 1 rouvre le choix d'option.
    setVarianteId(null);
    setErreurs([]);
    setEtape(1);
  }

  const choixVarianteEnCours = etape === 1 && !!prestation && prestation.variantes.length > 0;

  return (
    <div className="px-5 py-[30px] md:px-12 md:py-[58px]">
      <div className="flex gap-1.5 md:gap-2">
        {ETAPES.map((label, i) => (
          <div
            key={label}
            className={`h-[3px] flex-1 rounded-full ${i < etape ? "bg-brownred" : "bg-coffee/10"}`}
          />
        ))}
      </div>
      <div className="mt-2.5 flex justify-between font-sans text-[8.5px] font-bold tracking-[0.14em] text-taupe uppercase md:mt-3 md:text-[9.5px] md:tracking-[0.18em]">
        {ETAPES.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>

      {/* scroll-mt : sous l'en-tête collant du site. */}
      <div ref={etapeRef} tabIndex={-1} className="mt-6 scroll-mt-24 outline-none md:mt-9">
        {choixVarianteEnCours && prestation && (
          <div>
            <button type="button" onClick={() => setPrestationId(null)} className={LIEN_RETOUR}>
              ← Changer de soin
            </button>
            <h2 className={`mt-3.5 md:mt-4 ${TITRE_ETAPE}`}>{prestation.nom}</h2>
            <PastillePromotion promotion={prestation.promotion} className="mt-2.5" />
            <p className="mt-4 max-w-[560px] text-[13.5px] leading-[1.6] text-clay md:mt-5 md:text-[14.5px] md:leading-[1.7]">
              La carte désigne une option précise : la durée et le prix en dépendent.
            </p>
            <div className="mt-[22px] grid grid-cols-1 gap-[11px] md:mt-[26px] md:grid-cols-2 md:gap-3.5">
              {prestation.variantes.map((v) => (
                <CarteChoix
                  key={v.id}
                  onClick={() => choisirVariante(v.id)}
                  titre={v.nom}
                  duree={v.duree}
                  prix={prixAfficheTarif(v.prixCentimes, prestation.promotion, prixLabel)}
                />
              ))}
            </div>
          </div>
        )}

        {etape === 1 && !choixVarianteEnCours && (
          <div>
            <h2 className={TITRE_ETAPE}>Quel soin souhaitez-vous offrir ?</h2>
            {groupes.length === 0 && (
              <p className="mt-4 text-[14px] leading-[1.65] text-clay">
                Aucun soin n&apos;est proposé en carte cadeau pour le moment. Appelez le salon au{" "}
                <a href={TELEPHONE_SALON_LIEN} className="font-bold whitespace-nowrap underline">
                  {TELEPHONE_SALON}
                </a>
                .
              </p>
            )}
            {groupes.map(({ categorie, prestations: soins }) => (
              <div key={categorie.id} className="mt-[22px] md:mt-[26px]">
                {groupes.length > 1 && (
                  <h3 className="mb-3 font-sans text-[10.5px] font-bold tracking-[0.18em] text-brownred uppercase">
                    {categorie.nom}
                  </h3>
                )}
                <div className="grid grid-cols-1 gap-[11px] md:grid-cols-3 md:gap-3.5">
                  {soins.map((p) => (
                    <CarteChoix
                      key={p.id}
                      onClick={() => choisirPrestation(p)}
                      titre={p.nom}
                      duree={p.duree}
                      prix={prixAffichePrestation(p, p.promotion, prixLabel)}
                      promotion={p.promotion}
                      accroche={p.accroche}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {etape === 2 && prestation && (
          <form
            noValidate
            onSubmit={payer}
            className="md:grid md:grid-cols-[1.35fr_1fr] md:items-start md:gap-11"
          >
            <div>
              <button type="button" onClick={modifierLeSoin} className={LIEN_RETOUR}>
                ← Modifier le soin
              </button>
              <h2 className={`mt-3.5 md:mt-4 ${TITRE_ETAPE}`}>Vos informations</h2>

              <fieldset className="mt-7 md:mt-9">
                <legend className={TITRE_SECTION}>Vos coordonnées</legend>
                <p className="mt-2 text-[13.5px] leading-[1.6] text-clay md:text-[14.5px]">
                  La carte cadeau vous est envoyée par e-mail, à imprimer ou à transférer.
                </p>
                <div className="mt-5 flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-3.5">
                  <label className="block">
                    <span className={LABEL}>Prénom et nom</span>
                    <input
                      type="text"
                      name="acheteurNom"
                      autoComplete="name"
                      value={acheteurNom}
                      onChange={(e) => setAcheteurNom(e.target.value)}
                      placeholder="Awa Diallo"
                      className={`${CHAMP} border-coffee/[.14] focus:border-brownred/50`}
                    />
                  </label>
                  <label className="block">
                    <span className={LABEL}>E-mail</span>
                    <input
                      type="email"
                      name="acheteurEmail"
                      autoComplete="email"
                      value={acheteurEmail}
                      onChange={(e) => setAcheteurEmail(e.target.value)}
                      placeholder="awa@exemple.fr"
                      aria-invalid={emailInvalide}
                      className={`${CHAMP} ${
                        emailInvalide
                          ? "border-brownred/60 focus:border-brownred"
                          : "border-coffee/[.14] focus:border-brownred/50"
                      }`}
                    />
                    {emailInvalide && (
                      <span className="mt-1.5 block text-[11.5px] text-brownred">
                        Cet e-mail ne semble pas valide.
                      </span>
                    )}
                  </label>
                  <label className="block md:col-span-2">
                    <span className={LABEL}>
                      Téléphone{" "}
                      <span className="font-normal tracking-normal normal-case">(facultatif)</span>
                    </span>
                    <input
                      type="tel"
                      name="acheteurTelephone"
                      autoComplete="tel"
                      value={acheteurTelephone}
                      onChange={(e) => setAcheteurTelephone(e.target.value)}
                      placeholder="06 12 34 56 78"
                      className={`${CHAMP} border-coffee/[.14] focus:border-brownred/50`}
                    />
                  </label>
                </div>
              </fieldset>

              <fieldset className="mt-10 md:mt-14">
                <legend className={TITRE_SECTION}>Ce qui figure sur la carte</legend>
                <div className="mt-5 flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-3.5">
                  <label className="block">
                    <span className={LABEL}>Pour</span>
                    <input
                      type="text"
                      name="beneficiaireNom"
                      value={beneficiaireNom}
                      onChange={(e) => setBeneficiaireNom(e.target.value)}
                      placeholder="Nom de la personne qui reçoit le soin"
                      className={`${CHAMP} border-coffee/[.14] focus:border-brownred/50`}
                    />
                  </label>
                  <label className="block">
                    <span className={LABEL}>Offert par</span>
                    <input
                      type="text"
                      name="offertPar"
                      value={offertPar}
                      onChange={(e) => setOffertParSaisi(e.target.value)}
                      placeholder="Votre nom, ou « Toute la famille »"
                      className={`${CHAMP} border-coffee/[.14] focus:border-brownred/50`}
                    />
                  </label>
                </div>
              </fieldset>

              <label className="mt-6 flex cursor-pointer items-start gap-2.5 md:mt-8 md:max-w-[560px] md:gap-3">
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
            </div>

            <aside className="mt-8 rounded-3xl bg-white p-5 md:sticky md:top-24 md:mt-0 md:rounded-[30px] md:p-[30px]">
              <h2 className="font-sans text-[10px] font-bold tracking-[0.2em] text-brownred uppercase">
                Votre carte cadeau
              </h2>
              <div className="mt-2.5 font-serif text-xl leading-[1.2] md:mt-3.5 md:text-[26px]">
                {prestation ? libelleSoin(prestation.nom, variante?.nom) : "Soin à choisir"}
              </div>
              {tarif && (
                <div className="mt-1.5 flex items-center gap-2 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase md:mt-2">
                  <span>{dureeLabel(tarif.dureeMinutes)}</span>
                  <span className="h-[3px] w-[3px] rounded-full bg-sunflower" />
                  <Prix
                    prix={
                      codeApplique
                        ? {
                            prefixe: null,
                            prix: prixLabel(codeApplique.prixCentimes),
                            prixInitial: prixLabel(codeApplique.prixInitialCentimes),
                          }
                        : prixAfficheTarif(tarif.prixCentimes, prestation?.promotion, prixLabel)
                    }
                  />
                </div>
              )}
              {prestation && <PastillePromotion promotion={prestation.promotion} className="mt-2" />}

              <ul className="mt-4 flex flex-col gap-2.5 border-t border-coffee/10 pt-4 text-[13px] leading-[1.55] text-clay md:mt-[18px]">
                <li>
                  <b className="text-coffee">Valable 6 mois</b> à partir de l&apos;achat.
                </li>
                <li>
                  <b className="text-coffee">Envoyée par e-mail</b> à vous, en PDF, dès le paiement
                  reçu.
                </li>
                <li>
                  <b className="text-coffee">Rendez-vous par téléphone</b> : la personne qui la reçoit
                  appelle le salon au{" "}
                  <a href={TELEPHONE_SALON_LIEN} className="whitespace-nowrap underline">
                    {TELEPHONE_SALON}
                  </a>
                  .
                </li>
              </ul>

              {prestation && (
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
                  onRetirer={() => {
                    setCode("");
                    setVerification(null);
                  }}
                  className="mt-4"
                />
              )}

              <button
                type="submit"
                disabled={envoi}
                className="mt-5 w-full rounded-full bg-brownred py-4 font-sans text-sm font-bold tracking-[0.04em] text-ivory transition-all duration-200 hover:brightness-110 hover:shadow-[0_10px_24px_-12px_rgba(153,38,43,0.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-coffee active:scale-[0.98] disabled:cursor-wait disabled:opacity-70 md:mt-6"
              >
                {envoi ? "Redirection vers le paiement…" : prixAPayer !== null ? `Payer ${prixLabel(prixAPayer)}` : "Payer"}
              </button>

              <div aria-live="polite">
                {erreurs.length > 0 && (
                  <div
                    role="alert"
                    className="mt-4 rounded-2xl border border-brownred/20 bg-cottonrose/30 px-4 py-3 text-[12.5px] leading-[1.6] text-[#5c1a18]"
                  >
                    {erreurs.length === 1 ? (
                      <p>{erreurs[0]}</p>
                    ) : (
                      <ul className="flex list-disc flex-col gap-1 pl-4">
                        {erreurs.map((e) => (
                          <li key={e}>{e}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <p className="mt-4 text-[11.5px] leading-[1.6] text-clay">
                Paiement sécurisé par Stripe. Rétractation possible pendant 14 jours si la carte
                n&apos;a pas été utilisée.
              </p>
            </aside>
          </form>
        )}
      </div>
    </div>
  );
}

// Carte de choix (soin ou option) : un clic passe à la suite, comme dans la
// réservation.
function CarteChoix({
  onClick,
  titre,
  duree,
  prix,
  promotion = null,
  accroche,
}: {
  onClick: () => void;
  titre: string;
  duree: string;
  prix: PrixAffiche | null;
  promotion?: PromotionEnCours | null;
  accroche?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="block w-full rounded-[22px] border-2 border-transparent bg-white p-[18px] text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-brownred/25 hover:bg-cottonrose/25 hover:shadow-[0_10px_24px_-14px_rgba(32,10,9,0.35)] md:p-5"
    >
      <span className="block font-serif text-xl leading-[1.2] font-medium md:text-[22px]">
        {titre}
      </span>
      <span className="mt-[7px] flex items-center gap-2 font-sans text-[11px] font-bold tracking-[0.14em] text-brownred uppercase">
        <span>{duree}</span>
        <span className="h-[3px] w-[3px] rounded-full bg-sunflower" />
        <Prix prix={prix} />
      </span>
      <PastillePromotion promotion={promotion} className="mt-2" />
      {accroche && (
        <span className="mt-2 block text-[12.5px] text-clay md:mt-2.5 md:text-[13px]">
          {accroche}
        </span>
      )}
    </button>
  );
}
