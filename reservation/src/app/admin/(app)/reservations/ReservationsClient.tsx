"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import StatusChip from "@/components/admin/StatusChip";
import {
  BandeauEmailNonDelivre,
  CompteurEmailsNonDelivres,
  type AlerteEmailUI,
} from "@/components/admin/EmailNonDelivre";
import Modal from "@/components/admin/Modal";
import {
  annulerReservation,
  listerCreneauxPourReport,
  reporterReservation,
  type CreneauReport,
} from "@/lib/actions/reservations-admin";
import { jourCourtLabel } from "@/lib/calendrier";
import NouvelleReservation, { type GroupeSoins } from "./NouvelleReservation";
import ReponsesQuestionnaire from "./ReponsesQuestionnaire";
import type { ReponseFigee } from "@/lib/questionnaire";
import {
  PERIODE_DEFAUT,
  PERIODES,
  type Periode,
} from "@/lib/periodes-reservations";

type Item = {
  id: string;
  jourIso: string;
  jour: string;
  heure: string;
  nom: string;
  // "" : saisie par la praticienne sans email (ADR-0012), à prévenir par téléphone.
  email: string;
  telephone: string;
  origine: "site" | "salon";
  prestation: string;
  // Prestation sans la Variante : la valeur du filtre « prestation ».
  prestationBase: string;
  duree: string;
  // Prix figé à la réservation ("" pour les plus anciennes), avec la
  // promotion : « 32 € (au lieu de 40 €, Offre de janvier) ».
  prix: string;
  // Promotion appliquée (ADR-0013) : valeur et libellé du filtre, "" sinon.
  promotionId: string;
  promotion: string;
  // « Carte cadeau STG-XXXX » si réglée par une carte, sinon "".
  carteCadeau: string;
  statut: string;
  statutLabel: string;
  actionnable: boolean;
  // Réponses au Questionnaire du soin (ADR-0014), figées à la réservation.
  reponses: ReponseFigee[];
  // Emails refusés par la messagerie du client, à traiter (ADR-0015).
  emailsNonDelivres: AlerteEmailUI[];
};

export type { Item as ReservationItem };

const STATUTS = [
  { valeur: "toutes", label: "Toutes" },
  { valeur: "confirmee", label: "Confirmée" },
  { valeur: "honoree", label: "Honorée" },
  { valeur: "no_show", label: "No-show" },
  { valeur: "annulee", label: "Annulée" },
] as const;
type FiltreStatut = (typeof STATUTS)[number]["valeur"];

const ORIGINES = [
  { valeur: "toutes", label: "Toutes les origines" },
  { valeur: "site", label: "Site" },
  { valeur: "salon", label: "Salon" },
] as const;
type FiltreOrigine = (typeof ORIGINES)[number]["valeur"];

// Sans accents ni casse ; les espaces sont retirés pour qu'un téléphone se
// retrouve tapé d'un bloc (« 0761 » trouve « 07 61 04 83 22 »).
const normaliser = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, "");

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brownred";
const LIBELLE_PASTILLE =
  "font-sans text-[10px] font-bold tracking-[0.14em] uppercase";
// Statuts : contrôle segmenté (choix exclusif), volontairement distinct des
// onglets À venir / Historique qui sont pleins.
const segment = (actif: boolean) =>
  `shrink-0 rounded-full px-3.5 py-2 ${LIBELLE_PASTILLE} ${FOCUS} ${
    actif
      ? "bg-white text-coffee shadow-[0_1px_3px_rgba(32,10,9,0.14)]"
      : "text-clay hover:text-coffee"
  }`;
const CHAMP =
  "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3 text-sm text-coffee";
const ETIQUETTE =
  "max-md:sr-only mb-1.5 block font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase";

export default function ReservationsClient({
  avenir,
  historique,
  periode,
  groupes,
}: {
  avenir: Item[];
  historique: Item[];
  periode: Periode;
  groupes: GroupeSoins[];
}) {
  const router = useRouter();
  const [chargement, startTransition] = useTransition();
  const [tab, setTab] = useState<"avenir" | "histo">("avenir");
  const [recherche, setRecherche] = useState("");
  const [prestation, setPrestation] = useState("");
  const [promotion, setPromotion] = useState("");
  const [statut, setStatut] = useState<FiltreStatut>("toutes");
  const [carteSeule, setCarteSeule] = useState(false);
  const [origine, setOrigine] = useState<FiltreOrigine>("toutes");
  const [filtresOuverts, setFiltresOuverts] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [annulation, setAnnulation] = useState(false);
  const [erreurAnnulation, setErreurAnnulation] = useState(false);
  const [nouvelle, setNouvelle] = useState(false);

  const histo = tab === "histo";
  const base = histo ? historique : avenir;

  const prestations = useMemo(
    () =>
      [
        ...new Set(
          [...avenir, ...historique]
            .map((r) => r.prestationBase)
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b, "fr")),
    [avenir, historique],
  );

  // Promotions présentes dans les réservations chargées, par nom.
  const promotions = useMemo(() => {
    const parId = new Map<string, string>();
    for (const r of [...avenir, ...historique]) {
      if (r.promotionId) parId.set(r.promotionId, r.promotion);
    }
    return [...parId]
      .map(([id, nom]) => ({ id, nom }))
      .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  }, [avenir, historique]);

  const liste = useMemo(() => {
    const q = normaliser(recherche);
    return base.filter(
      (r) =>
        (!prestation || r.prestationBase === prestation) &&
        (!promotion || r.promotionId === promotion) &&
        (!carteSeule || r.carteCadeau !== "") &&
        (origine === "toutes" || r.origine === origine) &&
        (!histo || statut === "toutes" || r.statut === statut) &&
        (!q ||
          [r.nom, r.email, r.telephone, r.carteCadeau].some((v) =>
            normaliser(v).includes(q),
          )),
    );
  }, [base, recherche, prestation, promotion, carteSeule, origine, histo, statut]);

  // Filtres repliés sur mobile : leur nombre s'affiche sur le bouton.
  const nbFiltres =
    Number(prestation !== "") +
    Number(promotion !== "") +
    Number(carteSeule) +
    Number(origine !== "toutes") +
    (histo
      ? Number(statut !== "toutes") + Number(periode !== PERIODE_DEFAUT)
      : 0);
  const filtrage = nbFiltres > 0 || recherche.trim() !== "";

  function changerPeriode(p: Periode) {
    startTransition(() => {
      router.replace(p === PERIODE_DEFAUT ? "?" : `?periode=${p}`, {
        scroll: false,
      });
    });
  }

  function effacerFiltres() {
    setRecherche("");
    setPrestation("");
    setPromotion("");
    setStatut("toutes");
    setCarteSeule(false);
    setOrigine("toutes");
    if (histo && periode !== PERIODE_DEFAUT) changerPeriode(PERIODE_DEFAUT);
  }

  const trouver = (id: string | null) => base.find((r) => r.id === id) ?? null;
  const detail = trouver(detailId);
  const report = reportId
    ? (avenir.find((r) => r.id === reportId) ?? null)
    : null;
  const cancel = trouver(cancelId);

  function fermerTout() {
    setDetailId(null);
    setReportId(null);
    setCancelId(null);
    setErreurAnnulation(false);
  }

  const libellePeriode =
    PERIODES.find((p) => p.valeur === periode)?.label.toLowerCase() ?? "";

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3.5">
        <div>
          <div className="font-sans text-[9.5px] font-bold tracking-[0.22em] text-brownred uppercase">
            Réservations
          </div>
          <h1 className="mt-2 font-serif text-[29px] font-normal md:text-[36px]">
            {tab === "avenir" ? "À venir" : "Historique"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setNouvelle(true)}
            className={`min-h-11 rounded-full bg-sunflower px-[18px] py-2.5 font-sans text-[10px] font-bold tracking-[0.14em] text-coffee uppercase md:min-h-0 ${FOCUS}`}
          >
            Nouvelle réservation
          </button>
          <div className="flex gap-1.5 rounded-full bg-coffee/[0.06] p-1">
            <button
              type="button"
              onClick={() => setTab("avenir")}
              className={`min-h-11 rounded-full px-[18px] py-2.5 font-sans md:min-h-0 text-[10px] font-bold tracking-[0.14em] uppercase ${
                tab === "avenir" ? "bg-coffee text-ivory" : "text-clay"
              }`}
            >
              À venir
            </button>
            <button
              type="button"
              onClick={() => setTab("histo")}
              className={`min-h-11 rounded-full px-[18px] py-2.5 font-sans md:min-h-0 text-[10px] font-bold tracking-[0.14em] uppercase ${
                tab === "histo" ? "bg-coffee text-ivory" : "text-clay"
              }`}
            >
              Historique
            </button>
          </div>
        </div>
      </div>

      <CompteurEmailsNonDelivres
        elements={avenir
          .filter((r) => r.emailsNonDelivres.length > 0)
          .map((r) => ({ id: r.id, nom: `${r.nom} · ${r.jour}` }))}
        onOuvrir={(id) => {
          setTab("avenir");
          setDetailId(id);
        }}
      />

      {/* Filtres : un seul jeu de champs. Mobile : recherche + bouton qui déplie
          le reste. Desktop : recherche et listes sur une ligne, statuts et carte cadeau dessous. */}
      <div className="mt-5 rounded-[18px] bg-white p-3.5 md:flex md:flex-wrap md:items-end md:gap-x-3 md:gap-y-4 md:p-4">
        <div className="flex gap-2 md:contents">
          <label className="min-w-0 flex-1 md:basis-full lg:min-w-[240px] lg:basis-0">
            <span className={ETIQUETTE}>Rechercher</span>
            <input
              type="search"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder="Nom, email, téléphone, carte…"
              className={CHAMP}
            />
          </label>
          <button
            type="button"
            aria-expanded={filtresOuverts}
            aria-controls="filtres-reservations"
            onClick={() => setFiltresOuverts((o) => !o)}
            className={`inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-full px-4 md:hidden ${LIBELLE_PASTILLE} ${FOCUS} ${
              nbFiltres > 0
                ? "bg-coffee text-ivory"
                : filtresOuverts
                  ? "bg-coffee/15 text-coffee"
                  : "bg-coffee/[0.06] text-clay"
            }`}
          >
            Filtres{nbFiltres > 0 ? ` (${nbFiltres})` : ""}
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className={`h-3 w-3 transition-transform duration-200 ${filtresOuverts ? "rotate-180" : ""}`}
            >
              <path
                d="M2.5 4.5 6 8l3.5-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        <div
          id="filtres-reservations"
          className={`${filtresOuverts ? "flex" : "hidden"} mt-3 flex-col gap-3 md:contents`}
        >
          <div className="grid grid-cols-2 gap-2 md:contents">
            <label className="block min-w-0 md:w-[210px]">
              <span className={ETIQUETTE}>Prestation</span>
              <select
                value={prestation}
                onChange={(e) => setPrestation(e.target.value)}
                className={CHAMP}
              >
                <option value="">Tous les soins</option>
                {prestations.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            {promotions.length > 0 && (
              <label className="block min-w-0 md:w-[210px]">
                <span className={ETIQUETTE}>Promotion</span>
                <select
                  value={promotion}
                  onChange={(e) => setPromotion(e.target.value)}
                  className={CHAMP}
                >
                  <option value="">Toutes les promotions</option>
                  {promotions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nom}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {histo && (
              <label className="block min-w-0 md:w-[190px]">
                <span className={ETIQUETTE}>Période</span>
                <select
                  value={periode}
                  onChange={(e) => changerPeriode(e.target.value as Periode)}
                  className={CHAMP}
                >
                  {PERIODES.map((p) => (
                    <option key={p.valeur} value={p.valeur}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label
              className={`block min-w-0 md:w-[190px] ${
                // Mobile, deux colonnes : l'origine prend la ligne entière
                // quand les listes qui la précèdent la remplissent.
                (1 + Number(promotions.length > 0) + Number(histo)) % 2 === 0
                  ? "col-span-2"
                  : ""
              }`}
            >
              <span className={ETIQUETTE}>Origine</span>
              <select
                value={origine}
                onChange={(e) => setOrigine(e.target.value as FiltreOrigine)}
                className={CHAMP}
              >
                {ORIGINES.map((o) => (
                  <option key={o.valeur} value={o.valeur}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {histo && (
              <label className="col-span-2 block md:hidden">
                <span className={ETIQUETTE}>Statut</span>
                <select
                  value={statut}
                  onChange={(e) => setStatut(e.target.value as FiltreStatut)}
                  className={CHAMP}
                >
                  {STATUTS.map((s) => (
                    <option key={s.valeur} value={s.valeur}>
                      {s.valeur === "toutes" ? "Tous les statuts" : s.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div
            className={`flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:gap-x-5 md:gap-y-3 ${histo ? "md:basis-full" : "md:pb-1"}`}
          >
            {histo && (
              <div className="hidden md:block">
                <div
                  className="flex w-max gap-0.5 rounded-full bg-coffee/[0.06] p-1"
                  role="group"
                  aria-label="Filtrer par statut"
                >
                  {STATUTS.map((s) => (
                    <button
                      key={s.valeur}
                      type="button"
                      aria-pressed={statut === s.valeur}
                      onClick={() => setStatut(s.valeur)}
                      className={segment(statut === s.valeur)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div
              className={histo ? "xl:border-l xl:border-coffee/10 xl:pl-5" : ""}
            >
              <button
                type="button"
                aria-pressed={carteSeule}
                onClick={() => setCarteSeule((c) => !c)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 whitespace-nowrap md:min-h-0 md:py-2.5 ${LIBELLE_PASTILLE} ${FOCUS} ${
                  carteSeule
                    ? "border-brownred/30 bg-cottonrose text-brownred"
                    : "border-coffee/15 text-clay hover:border-coffee/30 hover:text-coffee"
                }`}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 14 14"
                  className="h-3.5 w-3.5 shrink-0"
                >
                  <rect
                    x="0.75"
                    y="0.75"
                    width="12.5"
                    height="12.5"
                    rx="3.5"
                    fill={carteSeule ? "currentColor" : "none"}
                    stroke="currentColor"
                    strokeWidth="1.3"
                  />
                  {carteSeule && (
                    <path
                      d="M4 7.2 6.1 9.2 10 5"
                      fill="none"
                      stroke="#fff"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </svg>
                Payée par carte cadeau
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        className="mt-3 flex min-h-[22px] flex-wrap items-baseline gap-x-3 px-1 text-[12.5px] text-clay"
        aria-live="polite"
      >
        <span className={chargement ? "opacity-50" : ""}>
          {chargement
            ? "Chargement…"
            : `${liste.length} réservation${liste.length > 1 ? "s" : ""}${
                histo ? ` · ${libellePeriode}` : ""
              }`}
        </span>
        {filtrage && (
          <button
            type="button"
            onClick={effacerFiltres}
            className="font-bold text-brownred underline-offset-2 hover:underline"
          >
            Effacer les filtres
          </button>
        )}
      </div>

      {liste.length === 0 ? (
        <div className="mt-3 rounded-[18px] bg-white p-[44px_26px] text-center">
          <div className="mx-auto h-11 w-11 rounded-full bg-cottonrose" />
          <div className="mt-4 font-serif text-[22px]">
            {base.length > 0
              ? "Aucune réservation ne correspond"
              : tab === "avenir"
                ? "Aucune réservation à venir"
                : periode === "tout"
                  ? "Aucune réservation passée"
                  : "Aucune réservation sur cette période"}
          </div>
          <p className="mx-auto mt-2 max-w-[340px] text-[13px] leading-[1.6] text-clay">
            {base.length > 0
              ? "Essayez une autre recherche ou effacez les filtres."
              : tab === "avenir"
                ? "Les réservations prises sur le site ou saisies ici apparaîtront dans cette liste."
                : periode === "tout"
                  ? "L'historique se remplira au fil des soins."
                  : "Élargissez la période pour voir les réservations plus anciennes."}
          </p>
        </div>
      ) : (
        <>
          {/* mobile : cartes */}
          <div className="mt-3 flex flex-col gap-2.5 md:hidden">
            {liste.map((r) => (
              <div key={r.id} className="rounded-2xl bg-white p-[16px_18px]">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
                    {r.jour}
                  </div>
                  <StatusChip label={r.statutLabel} />
                </div>
                <div className="mt-2.5 flex items-baseline gap-3.5">
                  <div className="font-serif text-[21px] leading-none">
                    {r.heure}
                  </div>
                  <div>
                    <div className="text-[15px] font-bold">{r.nom}</div>
                    <div className="mt-0.5 text-[12.5px] text-clay">
                      {r.prestation} · {r.duree}
                    </div>
                    {r.carteCadeau && (
                      <div className="mt-0.5 text-[11.5px] font-bold text-brownred">
                        {r.carteCadeau}
                      </div>
                    )}
                    {r.reponses.length > 0 && <PastilleQuestionnaire />}
                    {!r.email && (
                      <div className="mt-0.5 text-[11.5px]">
                        <SansEmail />
                        {r.telephone && (
                          <>
                            {" · "}
                            <a
                              href={`tel:${r.telephone}`}
                              className="text-coffee underline-offset-2 hover:underline"
                            >
                              {r.telephone}
                            </a>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-3.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailId(r.id)}
                    className="min-h-[46px] min-w-[96px] flex-1 rounded-full bg-coffee/[0.06] text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
                  >
                    Détail
                  </button>
                  {r.actionnable && (
                    <>
                      <button
                        type="button"
                        onClick={() => setReportId(r.id)}
                        className="min-h-[46px] min-w-[96px] flex-1 rounded-full bg-sunflower text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
                      >
                        Reporter
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelId(r.id)}
                        className="min-h-[46px] min-w-[96px] flex-1 rounded-full border border-brownred/40 text-[10px] font-bold tracking-[0.14em] text-brownred uppercase"
                      >
                        Annuler
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* desktop : tableau */}
          <div className="mt-3 hidden overflow-hidden rounded-[18px] bg-white md:block">
            <div className="grid grid-cols-[1.1fr_1.5fr_1.4fr_1.5fr_0.9fr_1.5fr] gap-2.5 bg-coffee/5 px-5 py-3.5 font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase">
              <div>Créneau</div>
              <div>Cliente</div>
              <div>Contact</div>
              <div>Prestation</div>
              <div>Statut</div>
              <div className="text-right">Actions</div>
            </div>
            {liste.map((r) => (
              <div
                key={r.id}
                className="grid grid-cols-[1.1fr_1.5fr_1.4fr_1.5fr_0.9fr_1.5fr] items-center gap-2.5 border-t border-coffee/[0.07] px-5 py-[15px]"
              >
                <div>
                  <div className="font-sans text-[10px] font-bold tracking-[0.13em] text-taupe uppercase">
                    {r.jour}
                  </div>
                  <div className="font-serif text-[19px] leading-tight">
                    {r.heure}
                  </div>
                </div>
                <div className="text-sm font-bold">{r.nom}</div>
                <div className="flex flex-col text-[12.5px] leading-[1.5] text-clay">
                  {r.telephone && (
                    <a
                      href={`tel:${r.telephone}`}
                      className="text-coffee hover:underline"
                    >
                      {r.telephone}
                    </a>
                  )}
                  {r.email ? (
                    <a
                      href={`mailto:${r.email}`}
                      className="text-coffee hover:underline"
                    >
                      {r.email}
                    </a>
                  ) : (
                    <SansEmail />
                  )}
                </div>
                <div className="text-[13px]">
                  {r.prestation}
                  <div className="mt-0.5 text-[11.5px] text-taupe">
                    {r.duree}
                  </div>
                  {r.carteCadeau && (
                    <div className="mt-0.5 text-[11.5px] font-bold text-brownred">
                      {r.carteCadeau}
                    </div>
                  )}
                  {r.reponses.length > 0 && <PastilleQuestionnaire />}
                </div>
                <div>
                  <StatusChip label={r.statutLabel} />
                </div>
                <div className="flex flex-col gap-1.5 justify-self-end xl:flex-row">
                  <button
                    type="button"
                    onClick={() => setDetailId(r.id)}
                    className="rounded-full bg-coffee/[0.06] whitespace-nowrap px-3.5 py-2.5 font-sans text-[9.5px] font-bold tracking-[0.12em] text-coffee uppercase"
                  >
                    Détail
                  </button>
                  {r.actionnable && (
                    <>
                      <button
                        type="button"
                        onClick={() => setReportId(r.id)}
                        className="rounded-full bg-sunflower whitespace-nowrap px-3.5 py-2.5 font-sans text-[9.5px] font-bold tracking-[0.12em] text-coffee uppercase"
                      >
                        Reporter
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelId(r.id)}
                        className="rounded-full border border-brownred/35 whitespace-nowrap px-3.5 py-2.5 font-sans text-[9.5px] font-bold tracking-[0.12em] text-brownred uppercase"
                      >
                        Annuler
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {detail && (
        <Modal onClose={fermerTout}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
                Réservation
              </div>
              <div className="mt-1.5 font-serif text-[25px]">{detail.nom}</div>
            </div>
            <StatusChip label={detail.statutLabel} />
          </div>
          <div className="mt-4 flex flex-col">
            <Ligne
              label="Créneau"
              valeur={`${detail.jour} · ${detail.heure}`}
            />
            <Ligne label="Prestation" valeur={detail.prestation} />
            <Ligne label="Durée" valeur={detail.duree} />
            {detail.prix && <Ligne label="Prix" valeur={detail.prix} />}
            {detail.carteCadeau && (
              <Ligne label="Réglé par" valeur={detail.carteCadeau} />
            )}
            <Ligne
              label="Téléphone"
              valeur={detail.telephone || "—"}
              href={detail.telephone ? `tel:${detail.telephone}` : undefined}
            />
            <Ligne
              label="Origine"
              valeur={detail.origine === "salon" ? "Salon" : "Site"}
            />
            <Ligne
              label="Email"
              valeur={detail.email || "Sans email : à prévenir par téléphone"}
              href={detail.email ? `mailto:${detail.email}` : undefined}
              last
            />
          </div>
          {detail.emailsNonDelivres.map((alerte) => (
            <BandeauEmailNonDelivre key={alerte.id} alerte={alerte} emailActuel={detail.email} />
          ))}
          <ReponsesQuestionnaire
            key={detail.id}
            reservationId={detail.id}
            reponses={detail.reponses}
            avecEmail={detail.email !== ""}
          />
          <div className="mt-5 flex flex-wrap gap-2">
            {detail.actionnable && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setReportId(detail.id);
                    setDetailId(null);
                  }}
                  className="min-h-[48px] min-w-[120px] flex-1 rounded-full bg-sunflower text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase"
                >
                  Reporter
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCancelId(detail.id);
                    setDetailId(null);
                  }}
                  className="min-h-[48px] min-w-[120px] flex-1 rounded-full border border-brownred/40 text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase"
                >
                  Annuler
                </button>
              </>
            )}
            <button
              type="button"
              onClick={fermerTout}
              className="min-h-[48px] min-w-[100px] flex-1 rounded-full bg-coffee/[0.07] text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase"
            >
              Fermer
            </button>
          </div>
        </Modal>
      )}

      {report && <ReportModal item={report} onClose={fermerTout} />}

      {nouvelle && (
        <NouvelleReservation
          groupes={groupes}
          onClose={() => {
            setNouvelle(false);
            router.refresh();
          }}
        />
      )}

      {cancel && (
        <Modal onClose={fermerTout} maxWidth="420px">
          <div className="font-serif text-2xl">Annuler cette réservation ?</div>
          <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">
            {cancel.nom} · {cancel.jour} · {cancel.heure} · {cancel.prestation}.
            Le créneau redevient disponible
            {cancel.email
              ? " et la cliente reçoit l'information."
              : ". Pas d'email : prévenez-la par téléphone."}
          </p>
          {erreurAnnulation && (
            <div className="mt-3 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred">
              L&apos;annulation n&apos;a pas pu être enregistrée. Réessayez.
            </div>
          )}
          <div className="mt-[22px] flex gap-2.5">
            <button
              type="button"
              disabled={annulation}
              onClick={async () => {
                setAnnulation(true);
                setErreurAnnulation(false);
                try {
                  await annulerReservation(cancel.id);
                  fermerTout();
                } catch {
                  setErreurAnnulation(true);
                } finally {
                  setAnnulation(false);
                }
              }}
              className={`min-h-[48px] flex-1 rounded-full text-[10.5px] font-bold tracking-[0.14em] uppercase ${
                annulation ? "bg-coffee/15 text-taupe" : "bg-brownred text-ivory"
              }`}
            >
              {annulation ? "Annulation…" : "Confirmer l'annulation"}
            </button>
            <button
              type="button"
              onClick={fermerTout}
              className="min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase"
            >
              Retour
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// Réservation saisie sans email (ADR-0012) : aucun email ne part, la
// praticienne prévient la cliente elle-même.
function SansEmail() {
  return <span className="font-bold text-brownred">Sans email</span>;
}

function PastilleQuestionnaire() {
  return <div className="mt-0.5 text-[11.5px] text-taupe">Questionnaire rempli</div>;
}

function Ligne({
  label,
  valeur,
  href,
  last,
}: {
  label: string;
  valeur: string;
  href?: string;
  last?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3.5 border-t border-coffee/10 py-3 ${last ? "border-b" : ""}`}
    >
      <span className="font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
        {label}
      </span>
      {href ? (
        <a
          href={href}
          className="text-right text-sm break-all text-coffee underline"
        >
          {valeur}
        </a>
      ) : (
        <span className="text-right text-sm break-all">{valeur}</span>
      )}
    </div>
  );
}

function ReportModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const [creneaux, setCreneaux] = useState<CreneauReport[] | null>(null);
  const [choix, setChoix] = useState<number | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    if (creneaux === null) {
      listerCreneauxPourReport(item.id).then(setCreneaux);
    }
  }, [creneaux, item.id]);

  async function confirmer() {
    if (choix === null || !creneaux) return;
    setEnvoi(true);
    const slot = creneaux[choix];
    const resultat = await reporterReservation(item.id, slot.jour, slot.heure);
    setEnvoi(false);
    if (resultat.ok) {
      onClose();
    } else if (resultat.conflit) {
      setErreur("Ce créneau vient d'être pris. Choisissez-en un autre.");
      setCreneaux(null);
      setChoix(null);
    } else {
      setErreur("Le report n'a pas pu être enregistré.");
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="480px">
      <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        Report
      </div>
      <div className="mt-1.5 font-serif text-2xl">{item.nom}</div>
      <div className="mt-1.5 text-[13px] leading-[1.55] text-clay">
        Créneau actuel : {item.jour} · {item.heure} · {item.prestation}
      </div>

      <div className="mt-5 font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        Créneaux disponibles
      </div>
      <div className="mt-2.5 flex flex-col gap-2">
        {creneaux === null ? (
          <div className="text-[12.5px] text-taupe">
            Recherche des créneaux…
          </div>
        ) : creneaux.length === 0 ? (
          <div className="text-[12.5px] text-taupe">
            Aucun créneau libre dans les 2 prochaines semaines.
          </div>
        ) : (
          creneaux.map((c, i) => (
            <button
              key={`${c.jour}-${c.heure}`}
              type="button"
              onClick={() => setChoix(i)}
              className={`flex min-h-[52px] items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-left ${
                choix === i
                  ? "border-brownred bg-cottonrose"
                  : "border-coffee/[.14] bg-white"
              }`}
            >
              <span className="text-[14.5px] font-bold">
                {jourCourtLabel(c.jour)}
              </span>
              <span className="font-serif text-[19px]">{c.heure}</span>
            </button>
          ))
        )}
      </div>
      <div className="mt-3 text-[11.5px] leading-[1.5] text-taupe">
        Seuls les créneaux compatibles avec la durée de la prestation, la
        semaine type, les indisponibilités et le battement sont proposés.
      </div>

      {erreur && (
        <div className="mt-3 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred">
          {erreur}
        </div>
      )}

      <div className="mt-5 flex gap-2.5">
        <button
          type="button"
          disabled={choix === null || envoi}
          onClick={confirmer}
          className={`min-h-[48px] flex-1 rounded-full text-[10.5px] font-bold tracking-[0.14em] uppercase ${
            choix === null || envoi
              ? "bg-coffee/15 text-taupe"
              : "bg-sunflower text-coffee"
          }`}
        >
          {envoi ? "Enregistrement…" : "Confirmer le report"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase"
        >
          Retour
        </button>
      </div>
    </Modal>
  );
}
