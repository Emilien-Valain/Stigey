"use client";

import { useMemo, useState } from "react";
import CodePromoAdmin, { type CodeAdmin } from "@/components/admin/CodePromoAdmin";
import Modal from "@/components/admin/Modal";
import {
  BandeauEmailNonDelivre,
  CompteurEmailsNonDelivres,
  type AlerteEmailUI,
} from "@/components/admin/EmailNonDelivre";
import ChoixCreneau from "@/components/admin/ChoixCreneau";
import CommandesEnAttente, { CopierLien, type CommandeItem } from "./CommandesEnAttente";
import { envoyerLienPaiementCarte, type StatutLien } from "@/lib/actions/commandes-cartes-admin";
import {
  creerReservationDepuisCarte,
  listerCreneauxPourCarte,
  marquerCarteRemboursee,
  prolongerCarte,
  renvoyerEmailCarte,
  vendreCarteAuSalon,
  type StatutEmail,
} from "@/lib/actions/cartes-cadeaux-admin";
import type { EtatCarte, OrigineCarte } from "@/lib/carte-cadeau/types";
import { jourCourtLabel } from "@/lib/calendrier";
import ChampsQuestionnaire from "@/components/ChampsQuestionnaire";
import { reponsesAEnvoyer, type Question, type Reponses } from "@/lib/questionnaire";

export type CarteItem = {
  id: string;
  numero: string;
  soin: string;
  prix: string;
  beneficiaire: string;
  offertPar: string;
  acheteur: string;
  acheteurEmail: string;
  acheteurTelephone: string;
  valableJusquAu: string; // "YYYY-MM-DD"
  finValidite: string; // « 6 juin 2027 »
  venduLe: string;
  origine: OrigineCarte;
  // Payée par le lien envoyé depuis l'admin (ADR-0015).
  parLien: boolean;
  etat: EtatCarte;
  envoyeeLe: string; // « 6 décembre 2026 à 14:32 », "" si jamais partie par email
  // Questionnaire actuel du soin de la carte (ADR-0014), facultatif ici.
  questions: Question[];
  // Email de la carte refusé par la messagerie de l'acheteur (ADR-0015).
  emailsNonDelivres: AlerteEmailUI[];
};

// La carte a une adresse mais n'est jamais partie : à renvoyer.
function emailEnAttente(c: CarteItem): boolean {
  return Boolean(c.acheteurEmail) && !c.envoyeeLe && c.etat !== "remboursee";
}

function statutEmail(c: CarteItem): string {
  if (!c.acheteurEmail) return "Pas d'email : carte remise imprimée";
  if (c.envoyeeLe) return `Envoyée le ${c.envoyeeLe}`;
  return "Pas encore envoyée";
}

export type SoinOffrable = {
  id: string;
  nom: string;
  tarif: string; // "" quand le soin a des Variantes
  variantes: { id: string; nom: string; tarif: string }[];
};

const ETATS: { valeur: EtatCarte; label: string }[] = [
  { valeur: "valide", label: "Valide" },
  { valeur: "utilisee", label: "Utilisée" },
  { valeur: "expiree", label: "Expirée" },
  { valeur: "remboursee", label: "Remboursée" },
];

const LABEL_ETAT = Object.fromEntries(ETATS.map((e) => [e.valeur, e.label])) as Record<
  EtatCarte,
  string
>;

// Même puce que StatusChip, couleurs propres aux états d'une carte.
const COULEUR_ETAT: Record<EtatCarte, string> = {
  valide: "bg-sunflower text-coffee",
  utilisee: "bg-coffee/[0.07] text-coffee",
  expiree: "bg-taupe/20 text-clay",
  remboursee: "bg-brownred/10 text-brownred",
};

function PuceEtat({ etat }: { etat: EtatCarte }) {
  return (
    <span
      className={`inline-block rounded-full px-[11px] py-[5px] text-[9.5px] font-bold tracking-[0.14em] whitespace-nowrap uppercase ${COULEUR_ETAT[etat]}`}
    >
      {LABEL_ETAT[etat]}
    </span>
  );
}

const urlPdf = (id: string) => `/admin/cartes-cadeaux/${id}/pdf`;

// Recherche par numéro ou par nom, sans tenir compte des accents ni de la casse.
const normaliser = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const BOUTON_PRINCIPAL =
  "min-h-[48px] flex-1 rounded-full bg-sunflower px-4 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase disabled:bg-coffee/15 disabled:text-taupe";
const BOUTON_SECONDAIRE =
  "min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase";
const CHAMP_SAISIE =
  "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee";

export default function CartesCadeauxClient({
  cartes,
  soins,
  commandes,
  paiementEnLigne,
}: {
  cartes: CarteItem[];
  soins: SoinOffrable[];
  commandes: CommandeItem[];
  // Stripe configuré : la vente peut se payer par lien (ADR-0015).
  paiementEnLigne: boolean;
}) {
  const [filtre, setFiltre] = useState<EtatCarte | "toutes">("toutes");
  const [recherche, setRecherche] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [vente, setVente] = useState(false);
  const [commandeId, setCommandeId] = useState<string | null>(null);

  const liste = useMemo(() => {
    const q = normaliser(recherche);
    return cartes.filter(
      (c) =>
        (filtre === "toutes" || c.etat === filtre) &&
        (!q ||
          [c.numero, c.beneficiaire, c.acheteur, c.offertPar].some((v) => normaliser(v).includes(q))),
    );
  }, [cartes, filtre, recherche]);

  // Relu dans les props à chaque rendu : après une action, la carte affichée
  // reflète la base (revalidatePath côté serveur).
  const detail = cartes.find((c) => c.id === detailId) ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3.5">
        <div>
          <div className="font-sans text-[9.5px] font-bold tracking-[0.22em] text-brownred uppercase">
            Soins offerts
          </div>
          <h1 className="mt-2 font-serif text-[29px] font-normal md:text-[36px]">Cartes cadeaux</h1>
        </div>
        <button
          type="button"
          onClick={() => setVente(true)}
          className="min-h-[46px] rounded-full bg-sunflower px-5 font-sans text-[10px] font-bold tracking-[0.14em] text-coffee uppercase"
        >
          Vendre une carte
        </button>
      </div>

      <CompteurEmailsNonDelivres
        elements={[
          ...commandes
            .filter((c) => c.emailsNonDelivres.length > 0)
            .map((c) => ({ id: c.id, nom: `${c.acheteur} · lien de paiement` })),
          ...cartes
            .filter((c) => c.emailsNonDelivres.length > 0)
            .map((c) => ({ id: c.id, nom: `${c.acheteur} · ${c.numero}` })),
        ]}
        onOuvrir={(id) => (commandes.some((c) => c.id === id) ? setCommandeId(id) : setDetailId(id))}
      />

      <CommandesEnAttente commandes={commandes} ouverte={commandeId} onOuvrir={setCommandeId} />

      <div className="mt-5 flex flex-col gap-3 md:flex-row md:items-center">
        <label className="md:w-[320px]">
          <span className="sr-only">Rechercher une carte</span>
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Numéro ou nom…"
            className={CHAMP_SAISIE}
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrer par état">
          {[{ valeur: "toutes" as const, label: "Toutes" }, ...ETATS].map((e) => (
            <button
              key={e.valeur}
              type="button"
              aria-pressed={filtre === e.valeur}
              onClick={() => setFiltre(e.valeur)}
              className={`rounded-full px-4 py-2.5 font-sans text-[10px] font-bold tracking-[0.14em] uppercase ${
                filtre === e.valeur ? "bg-coffee text-ivory" : "bg-coffee/[0.06] text-clay"
              }`}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>

      {liste.length === 0 ? (
        <div className="mt-5 rounded-[18px] bg-white p-[44px_26px] text-center">
          <div className="mx-auto h-11 w-11 rounded-full bg-cottonrose" />
          <div className="mt-4 font-serif text-[22px]">
            {cartes.length === 0 ? "Aucune carte cadeau" : "Aucune carte ne correspond"}
          </div>
          <p className="mx-auto mt-2 max-w-[340px] text-[13px] leading-[1.6] text-clay">
            {cartes.length === 0
              ? "Les cartes achetées sur le site ou vendues au salon apparaîtront ici."
              : "Essayez un autre numéro, un autre nom ou un autre état."}
          </p>
        </div>
      ) : (
        <>
          {/* mobile : cartes */}
          <ul className="mt-[18px] flex flex-col gap-2.5 md:hidden">
            {liste.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setDetailId(c.id)}
                  className="w-full rounded-2xl bg-white p-[16px_18px] text-left"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="font-serif text-[19px] leading-none">{c.numero}</div>
                    <PuceEtat etat={c.etat} />
                  </div>
                  <div className="mt-2.5 text-[15px] font-bold">{c.beneficiaire}</div>
                  <div className="mt-0.5 text-[12.5px] text-clay">{c.soin}</div>
                  <div className="mt-1 text-[11.5px] text-taupe">
                    Acheteur : {c.acheteur} · jusqu&apos;au {c.finValidite}
                  </div>
                  {emailEnAttente(c) && (
                    <div className="mt-1 text-[11.5px] font-bold text-brownred">Email non envoyé</div>
                  )}
                </button>
              </li>
            ))}
          </ul>

          {/* desktop : tableau */}
          <div className="mt-5 hidden overflow-hidden rounded-[18px] bg-white md:block">
            <div className="grid grid-cols-[0.9fr_1.6fr_1.3fr_1.3fr_1.1fr_0.9fr_0.7fr] gap-2.5 bg-coffee/5 px-5 py-3.5 font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase">
              <div>Numéro</div>
              <div>Soin</div>
              <div>Bénéficiaire</div>
              <div>Acheteur</div>
              <div>Valable jusqu&apos;au</div>
              <div>État</div>
              <div className="text-right">Actions</div>
            </div>
            {liste.map((c) => (
              <div
                key={c.id}
                className="grid grid-cols-[0.9fr_1.6fr_1.3fr_1.3fr_1.1fr_0.9fr_0.7fr] items-center gap-2.5 border-t border-coffee/[0.07] px-5 py-[15px]"
              >
                <div className="font-serif text-[17px]">{c.numero}</div>
                <div className="text-[13px]">
                  {c.soin}
                  <div className="mt-0.5 text-[11.5px] text-taupe">{c.prix}</div>
                </div>
                <div className="text-sm font-bold">{c.beneficiaire}</div>
                <div className="text-[13px] text-clay">
                  {c.acheteur}
                  {emailEnAttente(c) && (
                    <div className="mt-0.5 text-[11.5px] font-bold text-brownred">Email non envoyé</div>
                  )}
                </div>
                <div className="text-[13px]">{c.finValidite}</div>
                <div>
                  <PuceEtat etat={c.etat} />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDetailId(c.id)}
                    aria-label={`Détail de la carte ${c.numero}`}
                    className="rounded-full bg-coffee/[0.06] px-3.5 py-2.5 font-sans text-[9.5px] font-bold tracking-[0.12em] text-coffee uppercase"
                  >
                    Détail
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {detail && <DetailModal key={detail.id} carte={detail} onClose={() => setDetailId(null)} />}
      {vente && <VenteModal soins={soins} paiementEnLigne={paiementEnLigne} onClose={() => setVente(false)} />}
    </div>
  );
}

function Ligne({
  label,
  valeur,
  last,
  alerte,
}: {
  label: string;
  valeur: string;
  last?: boolean;
  alerte?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3.5 border-t border-coffee/10 py-3 ${last ? "border-b" : ""}`}
    >
      <span className="font-sans text-[10px] font-bold tracking-[0.16em] text-taupe uppercase">
        {label}
      </span>
      <span className={`text-right text-sm ${alerte ? "font-bold text-brownred" : ""}`}>{valeur}</span>
    </div>
  );
}

function Erreur({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mt-3 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred"
    >
      {message}
    </div>
  );
}

function Champ({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        {label}
      </span>
      {children}
    </label>
  );
}

type Panneau = "detail" | "email" | "prolonger" | "rembourser" | "reserver";

function DetailModal({ carte, onClose }: { carte: CarteItem; onClose: () => void }) {
  const [panneau, setPanneau] = useState<Panneau>("detail");
  const [email, setEmail] = useState(carte.acheteurEmail);
  const [date, setDate] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");

  const remboursable = carte.etat === "valide" || carte.etat === "expiree";

  function ouvrir(p: Panneau) {
    setPanneau(p);
    setErreur("");
    setInfo("");
  }

  async function executer(action: () => Promise<{ error?: string }>, succes: string) {
    setEnvoi(true);
    setErreur("");
    const resultat = await action();
    setEnvoi(false);
    if (resultat.error) {
      setErreur(resultat.error);
    } else {
      setPanneau("detail");
      setInfo(succes);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="500px">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
            Carte cadeau
          </div>
          <div className="mt-1.5 font-serif text-[25px]">{carte.numero}</div>
        </div>
        <PuceEtat etat={carte.etat} />
      </div>

      {panneau === "detail" && (
        <>
          <div className="mt-4 flex flex-col">
            <Ligne label="Soin" valeur={`${carte.soin} · ${carte.prix}`} />
            <Ligne label="Pour" valeur={carte.beneficiaire} />
            <Ligne label="Offert par" valeur={carte.offertPar} />
            <Ligne label="Acheteur" valeur={carte.acheteur} />
            <Ligne label="Email" valeur={carte.acheteurEmail || "—"} />
            <Ligne label="Envoi de la carte" valeur={statutEmail(carte)} alerte={emailEnAttente(carte)} />
            <Ligne label="Téléphone" valeur={carte.acheteurTelephone || "—"} />
            <Ligne label="Valable jusqu'au" valeur={carte.finValidite} />
            <Ligne
              label="Vendue"
              valeur={`${carte.parLien ? "Par lien de paiement" : carte.origine === "en_ligne" ? "En ligne" : "Au salon"}, le ${carte.venduLe}`}
              last
            />
          </div>

          {carte.emailsNonDelivres.map((alerte) => (
            <BandeauEmailNonDelivre key={alerte.id} alerte={alerte} emailActuel={carte.acheteurEmail} />
          ))}

          {info && (
            <div role="status" className="mt-3 rounded-[10px] bg-sunflower/40 px-3.5 py-2.5 text-[12.5px] text-coffee">
              {info}
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            {carte.etat === "valide" && (
              <button
                type="button"
                onClick={() => ouvrir("reserver")}
                className={`${BOUTON_PRINCIPAL} basis-full`}
              >
                Créer la réservation
              </button>
            )}
            {/* Carte valide : « Créer la réservation » reste l'action principale. */}
            <a
              href={urlPdf(carte.id)}
              download
              className={`${carte.etat === "valide" ? `${BOUTON_SECONDAIRE} flex-1` : BOUTON_PRINCIPAL} flex items-center justify-center`}
            >
              Télécharger le PDF
            </a>
            {carte.etat !== "remboursee" && (
              <>
                <button type="button" onClick={() => ouvrir("email")} className={`${BOUTON_SECONDAIRE} flex-1`}>
                  {carte.envoyeeLe ? "Renvoyer l'email" : "Envoyer l'email"}
                </button>
                <button type="button" onClick={() => ouvrir("prolonger")} className={`${BOUTON_SECONDAIRE} flex-1`}>
                  Prolonger
                </button>
              </>
            )}
            {remboursable && (
              <button
                type="button"
                onClick={() => ouvrir("rembourser")}
                className="min-h-[48px] flex-1 rounded-full border border-brownred/40 px-4 text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase"
              >
                Marquer remboursée
              </button>
            )}
            <button type="button" onClick={onClose} className={`${BOUTON_SECONDAIRE} flex-1`}>
              Fermer
            </button>
          </div>
        </>
      )}

      {panneau === "email" && (
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            executer(() => renvoyerEmailCarte(carte.id, email), `Email envoyé à ${email.trim()}, avec la carte en PDF.`);
          }}
        >
          <Champ label="Email de l'acheteur">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={CHAMP_SAISIE}
            />
          </Champ>
          <p className="mt-2 text-[11.5px] leading-[1.5] text-taupe">
            Corrigez l&apos;adresse si besoin : elle est enregistrée sur la carte. Le PDF est joint
            à l&apos;email.
          </p>
          <Erreur message={erreur} />
          <div className="mt-5 flex gap-2.5">
            <button type="submit" disabled={envoi} className={BOUTON_PRINCIPAL}>
              {envoi ? "Envoi…" : "Envoyer"}
            </button>
            <button type="button" onClick={() => ouvrir("detail")} className={BOUTON_SECONDAIRE}>
              Retour
            </button>
          </div>
        </form>
      )}

      {panneau === "prolonger" && (
        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            executer(() => prolongerCarte(carte.id, date), "Validité prolongée.");
          }}
        >
          <p className="text-[13px] leading-[1.55] text-clay">
            Valable aujourd&apos;hui jusqu&apos;au {carte.finValidite}. Le PDF portera la nouvelle
            date.
          </p>
          <div className="mt-4">
            <Champ label="Nouvelle date de fin">
              <input
                type="date"
                required
                min={lendemain(carte.valableJusquAu)}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={CHAMP_SAISIE}
              />
            </Champ>
          </div>
          <Erreur message={erreur} />
          <div className="mt-5 flex gap-2.5">
            <button type="submit" disabled={envoi || !date} className={BOUTON_PRINCIPAL}>
              {envoi ? "Enregistrement…" : "Prolonger"}
            </button>
            <button type="button" onClick={() => ouvrir("detail")} className={BOUTON_SECONDAIRE}>
              Retour
            </button>
          </div>
        </form>
      )}

      {panneau === "reserver" && (
        <ReservationDepuisCarte
          carte={carte}
          onRetour={() => ouvrir("detail")}
          onCreee={(message) => {
            setPanneau("detail");
            setInfo(message);
          }}
        />
      )}

      {panneau === "rembourser" && (
        <div className="mt-5">
          <div className="font-serif text-2xl">Marquer cette carte remboursée ?</div>
          <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">
            Remboursez d&apos;abord dans Stripe (ou en caisse pour une carte vendue au salon). La
            carte ne pourra plus servir, et ce choix est définitif.
          </p>
          <Erreur message={erreur} />
          <div className="mt-[22px] flex gap-2.5">
            <button
              type="button"
              disabled={envoi}
              onClick={() => executer(() => marquerCarteRemboursee(carte.id), "Carte marquée remboursée.")}
              className="min-h-[48px] flex-1 rounded-full bg-brownred text-[10.5px] font-bold tracking-[0.14em] text-ivory uppercase"
            >
              {envoi ? "Enregistrement…" : "Confirmer le remboursement"}
            </button>
            <button type="button" onClick={() => ouvrir("detail")} className={BOUTON_SECONDAIRE}>
              Retour
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// Date du jour à Paris ("YYYY-MM-DD"), borne basse du choix du jour.
function aujourdhuiAParis(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

// Réservation réglée par la carte (ADR-0011) : le soin est imposé, la
// praticienne choisit le jour puis le Créneau, et saisit les coordonnées du
// bénéficiaire (nom prérempli). Un Créneau pris entre-temps (ADR-0001) :
// message explicite, Créneaux rechargés, coordonnées gardées.
function ReservationDepuisCarte({
  carte,
  onRetour,
  onCreee,
}: {
  carte: CarteItem;
  onRetour: () => void;
  onCreee: (message: string) => void;
}) {
  const [jour, setJour] = useState("");
  const [heures, setHeures] = useState<string[] | null>(null);
  const [heure, setHeure] = useState("");
  const [nom, setNom] = useState(carte.beneficiaire);
  const [email, setEmail] = useState("");
  const [telephone, setTelephone] = useState("");
  const [reponses, setReponses] = useState<Reponses>({});
  const [chargement, setChargement] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  async function chargerCreneaux(j: string) {
    setHeure("");
    setHeures(null);
    if (!j) return;
    setChargement(true);
    const resultat = await listerCreneauxPourCarte(carte.id, j);
    setChargement(false);
    if (resultat.error) setErreur(resultat.error);
    else setHeures(resultat.heures ?? []);
  }

  async function confirmer(e: React.FormEvent) {
    e.preventDefault();
    setEnvoi(true);
    setErreur("");
    const resultat = await creerReservationDepuisCarte({
      carteId: carte.id,
      jour,
      heure,
      nom,
      email,
      telephone,
      reponses: reponsesAEnvoyer(reponses),
    });
    setEnvoi(false);
    if (resultat.conflit) {
      setErreur("Ce créneau vient d'être réservé. Choisissez-en un autre.");
      await chargerCreneaux(jour);
    } else if (resultat.error) {
      setErreur(resultat.error);
    } else {
      onCreee(
        `Réservation créée : ${jourCourtLabel(jour)} à ${heure}. ${
          email.trim()
            ? `Confirmation envoyée à ${email.trim()}.`
            : "Pas d'email : prévenez le bénéficiaire par téléphone."
        }`,
      );
    }
  }

  return (
    <form className="mt-5 flex flex-col gap-3.5" onSubmit={confirmer}>
      <p className="text-[13px] leading-[1.55] text-clay">
        {carte.soin}, réglé par la carte. Rendez-vous au plus tard le {carte.finValidite}.
      </p>
      <ChoixCreneau
        jour={jour}
        onJour={(j) => {
          setJour(j);
          setErreur("");
          chargerCreneaux(j);
        }}
        min={aujourdhuiAParis()}
        max={carte.valableJusquAu}
        heures={heures}
        chargement={chargement}
        heure={heure}
        onHeure={setHeure}
      />

      <Champ label="Nom du bénéficiaire">
        <input required value={nom} onChange={(e) => setNom(e.target.value)} className={CHAMP_SAISIE} />
      </Champ>
      <div className="grid gap-3.5 md:grid-cols-2">
        <Champ label="Email">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={CHAMP_SAISIE}
          />
        </Champ>
        <Champ label="Téléphone">
          <input
            type="tel"
            value={telephone}
            onChange={(e) => setTelephone(e.target.value)}
            className={CHAMP_SAISIE}
          />
        </Champ>
      </div>
      <p className="text-[11.5px] leading-[1.5] text-taupe">
        Email ou téléphone, au moins l&apos;un des deux. Avec un email, le bénéficiaire reçoit la
        confirmation (« Réglé par carte cadeau ») avec l&apos;invitation agenda.
      </p>

      {carte.questions.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
            Questionnaire (facultatif ici)
          </legend>
          <ChampsQuestionnaire
            questions={carte.questions}
            reponses={reponses}
            onChange={setReponses}
            contexte="admin"
          />
        </fieldset>
      )}

      <Erreur message={erreur} />
      <div className="mt-1.5 flex gap-2.5">
        <button type="submit" disabled={envoi || !heure} className={BOUTON_PRINCIPAL}>
          {envoi ? "Enregistrement…" : "Confirmer la réservation"}
        </button>
        <button type="button" onClick={onRetour} className={BOUTON_SECONDAIRE}>
          Retour
        </button>
      </div>
    </form>
  );
}

// "2027-06-06" -> "2027-06-07", sans fuseau horaire.
function lendemain(iso: string): string {
  const [a, m, j] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1, j + 1));
  return d.toISOString().slice(0, 10);
}

function VenteModal({
  soins,
  paiementEnLigne,
  onClose,
}: {
  soins: SoinOffrable[];
  paiementEnLigne: boolean;
  onClose: () => void;
}) {
  // « Au salon » : carte créée tout de suite. « En ligne » : lien de paiement
  // envoyé, la carte naît au paiement (ADR-0015).
  const [paiement, setPaiement] = useState<"salon" | "en_ligne">("salon");
  const [lienEnvoye, setLienEnvoye] = useState<{ lien: string; email: StatutLien } | null>(null);
  const [prestationId, setPrestationId] = useState("");
  const [varianteId, setVarianteId] = useState("");
  const [acheteurNom, setAcheteurNom] = useState("");
  const [acheteurEmail, setAcheteurEmail] = useState("");
  const [acheteurTelephone, setAcheteurTelephone] = useState("");
  const [beneficiaireNom, setBeneficiaireNom] = useState("");
  // « Offert par » suit le nom de l'acheteur tant qu'il n'a pas été modifié.
  const [offertPar, setOffertPar] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [vendue, setVendue] = useState<{ id: string; numero: string } | null>(null);
  const [statut, setStatut] = useState<StatutEmail>("sans_email");

  const soin = soins.find((s) => s.id === prestationId);
  const aVariantes = !!soin && soin.variantes.length > 0;
  const soinComplet = !!soin && (!aVariantes || varianteId !== "");
  // Code promo vérifié (ADR-0016) ; le client = l'acheteur.
  const cleSoin = `${prestationId}|${aVariantes ? varianteId : ""}`;
  const [codePromo, setCodePromo] = useState<{ pour: string; valeur: CodeAdmin } | null>(null);
  const codeApplique = codePromo?.pour === cleSoin ? codePromo.valeur : null;

  async function vendre(e: React.FormEvent) {
    e.preventDefault();
    setEnvoi(true);
    setErreur("");
    const saisie = {
      prestationId,
      varianteId: soin && soin.variantes.length > 0 ? varianteId || null : null,
      acheteurNom,
      acheteurEmail,
      acheteurTelephone: acheteurTelephone || null,
      beneficiaireNom,
      offertPar: offertPar ?? acheteurNom,
      code: codeApplique?.code,
      forcerCode: codeApplique?.forcer ?? false,
    };
    if (paiement === "en_ligne") {
      const commande = await envoyerLienPaiementCarte(saisie);
      setEnvoi(false);
      if (commande.error || !commande.lien) setErreur(commande.error ?? "La commande n'a pas pu être enregistrée.");
      else setLienEnvoye({ lien: commande.lien, email: commande.email ?? "echec" });
      return;
    }
    const resultat = await vendreCarteAuSalon(saisie);
    setEnvoi(false);
    if (resultat.error || !resultat.carteId || !resultat.numero) {
      setErreur(resultat.error ?? "La vente n'a pas pu être enregistrée.");
    } else {
      setVendue({ id: resultat.carteId, numero: resultat.numero });
      setStatut(resultat.email ?? "sans_email");
    }
  }

  async function envoyerEmail() {
    if (!vendue) return;
    setEnvoi(true);
    setErreur("");
    const resultat = await renvoyerEmailCarte(vendue.id, acheteurEmail);
    setEnvoi(false);
    if (resultat.error) setErreur(resultat.error);
    else setStatut("envoye");
  }

  if (lienEnvoye) {
    return (
      <Modal onClose={onClose} maxWidth="460px">
        <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
          Paiement en ligne
        </div>
        <div className="mt-1.5 font-serif text-[25px]">Commande enregistrée</div>
        <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">
          La carte sera créée et envoyée en PDF dès le paiement. Le lien est valable 30 jours ; la
          commande apparaît dans « En attente de paiement ».
        </p>
        {lienEnvoye.email === "envoye" ? (
          <div role="status" className="mt-3 rounded-[10px] bg-sunflower/40 px-3.5 py-2.5 text-[12.5px] text-coffee">
            ✓ Lien de paiement envoyé à <b>{acheteurEmail.trim()}</b>.
          </div>
        ) : (
          <div role="alert" className="mt-3 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred">
            {lienEnvoye.email === "echec"
              ? `L'email à ${acheteurEmail.trim()} n'est pas parti. Copiez le lien pour l'envoyer autrement, ou renvoyez-le depuis « En attente de paiement ».`
              : "L'envoi d'emails n'est pas configuré sur ce site : copiez le lien pour l'envoyer autrement."}
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <CopierLien lien={lienEnvoye.lien} className={BOUTON_PRINCIPAL} />
          <button type="button" onClick={onClose} className={`${BOUTON_SECONDAIRE} flex-1`}>
            Fermer
          </button>
        </div>
      </Modal>
    );
  }

  if (vendue) {
    return (
      <Modal onClose={onClose} maxWidth="460px">
        <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
          Carte vendue
        </div>
        <div className="mt-1.5 font-serif text-[25px]">{vendue.numero}</div>
        <p className="mt-2.5 text-[13.5px] leading-[1.6] text-clay">La vente est enregistrée.</p>
        {statut === "envoye" && (
          <div role="status" className="mt-3 rounded-[10px] bg-sunflower/40 px-3.5 py-2.5 text-[12.5px] text-coffee">
            ✓ Email envoyé à <b>{acheteurEmail.trim()}</b>, avec la carte en PDF.
          </div>
        )}
        {statut === "sans_email" && (
          <div role="status" className="mt-3 rounded-[10px] bg-coffee/[0.06] px-3.5 py-2.5 text-[12.5px] text-coffee">
            Aucun email envoyé (pas d&apos;adresse saisie). Imprimez la carte pour la remettre.
          </div>
        )}
        {(statut === "echec" || statut === "non_configure") && !erreur && (
          <div role="alert" className="mt-3 rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred">
            {statut === "echec"
              ? `L'email à ${acheteurEmail.trim()} n'est pas parti. Réessayez, ou imprimez la carte.`
              : "L'envoi d'emails n'est pas configuré sur ce site : aucun email n'est parti. Imprimez la carte."}
          </div>
        )}
        <Erreur message={erreur} />
        <div className="mt-5 flex flex-wrap gap-2">
          <a href={urlPdf(vendue.id)} download className={`${BOUTON_PRINCIPAL} flex items-center justify-center`}>
            Télécharger le PDF
          </a>
          {statut === "echec" && (
            <button type="button" disabled={envoi} onClick={envoyerEmail} className={`${BOUTON_SECONDAIRE} flex-1`}>
              {envoi ? "Envoi…" : "Réessayer l'envoi"}
            </button>
          )}
          <button type="button" onClick={onClose} className={`${BOUTON_SECONDAIRE} flex-1`}>
            Fermer
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} maxWidth="520px">
      <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        Vente au salon
      </div>
      <div className="mt-1.5 font-serif text-2xl">Vendre une carte cadeau</div>
      <p className="mt-1.5 text-[12.5px] leading-[1.55] text-clay">
        Prix du soin ce jour, promotion en cours comprise, valable 6 mois.
      </p>

      <form onSubmit={vendre} className="mt-5 flex flex-col gap-3.5">
        <fieldset>
          <legend className="mb-1.5 block font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase">
            Paiement
          </legend>
          <div className="flex flex-col gap-2 md:flex-row">
            <label className="flex flex-1 cursor-pointer items-start gap-2.5 rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3 text-[13px]">
              <input
                type="radio"
                name="paiement"
                checked={paiement === "salon"}
                onChange={() => setPaiement("salon")}
                className="mt-0.5 accent-brownred"
              />
              <span>
                <b>Au salon</b>
                <span className="block text-[11.5px] text-clay">TPE, espèces : carte créée tout de suite</span>
              </span>
            </label>
            <label
              className={`flex flex-1 items-start gap-2.5 rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3 text-[13px] ${paiementEnLigne ? "cursor-pointer" : "opacity-60"}`}
            >
              <input
                type="radio"
                name="paiement"
                disabled={!paiementEnLigne}
                checked={paiement === "en_ligne"}
                onChange={() => setPaiement("en_ligne")}
                className="mt-0.5 accent-brownred"
              />
              <span>
                <b>En ligne</b>
                <span className="block text-[11.5px] text-clay">
                  {paiementEnLigne
                    ? "Lien de paiement par email : carte créée au paiement"
                    : "Indisponible : paiement en ligne non configuré"}
                </span>
              </span>
            </label>
          </div>
        </fieldset>
        <Champ label="Soin">
          <select
            required
            value={prestationId}
            onChange={(e) => {
              setPrestationId(e.target.value);
              setVarianteId("");
            }}
            className={CHAMP_SAISIE}
          >
            <option value="">Choisir un soin…</option>
            {soins.map((s) => (
              <option key={s.id} value={s.id}>
                {s.tarif ? `${s.nom} — ${s.tarif}` : s.nom}
              </option>
            ))}
          </select>
        </Champ>
        {soin && soin.variantes.length > 0 && (
          <Champ label="Variante">
            <select
              required
              value={varianteId}
              onChange={(e) => setVarianteId(e.target.value)}
              className={CHAMP_SAISIE}
            >
              <option value="">Choisir une variante…</option>
              {soin.variantes.map((v) => (
                <option key={v.id} value={v.id}>
                  {`${v.nom} — ${v.tarif}`}
                </option>
              ))}
            </select>
          </Champ>
        )}
        <Champ label="Nom de l'acheteur">
          <input
            required
            value={acheteurNom}
            onChange={(e) => setAcheteurNom(e.target.value)}
            className={CHAMP_SAISIE}
          />
        </Champ>
        <div className="grid gap-3.5 md:grid-cols-2">
          <Champ
            label={
              paiement === "en_ligne"
                ? "Email (le lien de paiement y est envoyé)"
                : "Email (facultatif : la carte y est envoyée)"
            }
          >
            <input
              type="email"
              required={paiement === "en_ligne"}
              value={acheteurEmail}
              onChange={(e) => setAcheteurEmail(e.target.value)}
              className={CHAMP_SAISIE}
            />
          </Champ>
          <Champ label="Téléphone (facultatif)">
            <input
              type="tel"
              value={acheteurTelephone}
              onChange={(e) => setAcheteurTelephone(e.target.value)}
              className={CHAMP_SAISIE}
            />
          </Champ>
        </div>
        {soinComplet && (
          <CodePromoAdmin
            key={cleSoin}
            prestationId={prestationId}
            varianteId={aVariantes ? varianteId : null}
            email={acheteurEmail}
            telephone={acheteurTelephone}
            onChange={(valeur) => setCodePromo(valeur ? { pour: cleSoin, valeur } : null)}
            classeChamp={CHAMP_SAISIE}
          />
        )}
        <Champ label="Pour (bénéficiaire)">
          <input
            required
            value={beneficiaireNom}
            onChange={(e) => setBeneficiaireNom(e.target.value)}
            className={CHAMP_SAISIE}
          />
        </Champ>
        <Champ label="Offert par">
          <input
            required
            value={offertPar ?? acheteurNom}
            onChange={(e) => setOffertPar(e.target.value)}
            className={CHAMP_SAISIE}
          />
        </Champ>

        <Erreur message={erreur} />

        <div className="mt-1.5 flex gap-2.5">
          <button type="submit" disabled={envoi} className={BOUTON_PRINCIPAL}>
            {envoi
              ? "Enregistrement…"
              : paiement === "en_ligne"
                ? "Envoyer le lien de paiement"
                : "Enregistrer la vente"}
          </button>
          <button type="button" onClick={onClose} className={BOUTON_SECONDAIRE}>
            Annuler
          </button>
        </div>
      </form>
    </Modal>
  );
}
