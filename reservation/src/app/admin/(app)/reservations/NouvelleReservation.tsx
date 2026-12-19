"use client";

import { useState } from "react";
import CodePromoAdmin, { type CodeAdmin } from "@/components/admin/CodePromoAdmin";
import Modal from "@/components/admin/Modal";
import ChoixCreneau from "@/components/admin/ChoixCreneau";
import {
  creerReservationAdmin,
  listerCreneauxPourNouvelleReservation,
} from "@/lib/actions/reservations-admin";
import { jourCourtLabel } from "@/lib/calendrier";
import ChampsQuestionnaire from "@/components/ChampsQuestionnaire";
import { reponsesAEnvoyer, type Question, type Reponses } from "@/lib/questionnaire";

// Soins actifs du catalogue, groupés par Catégorie dans l'ordre de la
// praticienne (ADR-0008). `tarif` est "" quand le soin a des Variantes.
export type SoinReservable = {
  id: string;
  nom: string;
  tarif: string;
  variantes: { id: string; nom: string; tarif: string }[];
  // Questionnaire du soin (ADR-0014) : facultatif quand la praticienne saisit.
  questions: Question[];
};
export type GroupeSoins = { id: string; categorie: string; soins: SoinReservable[] };

const ETIQUETTE =
  "mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase";
const CHAMP =
  "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee";
const BOUTON_PRINCIPAL =
  "min-h-[48px] flex-1 rounded-full bg-sunflower px-4 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase disabled:bg-coffee/15 disabled:text-taupe";
const BOUTON_SECONDAIRE =
  "min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase";

// Date du jour à Paris ("YYYY-MM-DD"), borne basse du choix du jour.
function aujourdhuiAParis(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

// Réservation saisie par la praticienne (ADR-0012) : client au téléphone ou
// au salon. Soin → Variante → jour → Créneau libre → coordonnées (email
// facultatif, au moins un email ou un téléphone). Un Créneau pris entre-temps
// (ADR-0001) : message explicite, Créneaux rechargés, saisie gardée.
export default function NouvelleReservation({
  groupes,
  onClose,
}: {
  groupes: GroupeSoins[];
  onClose: () => void;
}) {
  const [prestationId, setPrestationId] = useState("");
  const [varianteId, setVarianteId] = useState("");
  const [jour, setJour] = useState("");
  const [heures, setHeures] = useState<string[] | null>(null);
  const [heure, setHeure] = useState("");
  const [nom, setNom] = useState("");
  const [email, setEmail] = useState("");
  const [telephone, setTelephone] = useState("");
  const [reponses, setReponses] = useState<Reponses>({});
  const [chargement, setChargement] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [creee, setCreee] = useState("");
  // Code promo vérifié (ADR-0016), pour le soin et la Variante vérifiés.
  const [codePromo, setCodePromo] = useState<{ pour: string; valeur: CodeAdmin } | null>(null);

  const soin = groupes.flatMap((g) => g.soins).find((s) => s.id === prestationId);
  const aVariantes = (soin?.variantes.length ?? 0) > 0;
  const soinComplet = soin !== undefined && (!aVariantes || varianteId !== "");
  const contactManquant = email.trim() === "" && telephone.trim() === "";
  const cleSoin = `${prestationId}|${aVariantes ? varianteId : ""}`;
  const codeApplique = codePromo?.pour === cleSoin ? codePromo.valeur : null;

  async function chargerCreneaux(p: string, v: string, j: string) {
    setHeure("");
    setHeures(null);
    const s = groupes.flatMap((g) => g.soins).find((x) => x.id === p);
    if (!s || !j || (s.variantes.length > 0 && !v)) return;
    setChargement(true);
    const resultat = await listerCreneauxPourNouvelleReservation(p, v || null, j);
    setChargement(false);
    if (resultat.error) setErreur(resultat.error);
    else setHeures(resultat.heures ?? []);
  }

  function changerSoin(p: string) {
    setPrestationId(p);
    setVarianteId("");
    setReponses({});
    setErreur("");
    chargerCreneaux(p, "", jour);
  }

  function changerVariante(v: string) {
    setVarianteId(v);
    setErreur("");
    chargerCreneaux(prestationId, v, jour);
  }

  function changerJour(j: string) {
    setJour(j);
    setErreur("");
    chargerCreneaux(prestationId, varianteId, j);
  }

  async function confirmer(e: React.FormEvent) {
    e.preventDefault();
    if (contactManquant) {
      setErreur("Indiquez un email ou un téléphone pour prévenir le client.");
      return;
    }
    setEnvoi(true);
    setErreur("");
    const resultat = await creerReservationAdmin({
      prestationId,
      varianteId: aVariantes ? varianteId : null,
      jour,
      heure,
      nom,
      email,
      telephone,
      reponses: reponsesAEnvoyer(reponses),
      code: codeApplique?.code,
      forcerCode: codeApplique?.forcer ?? false,
    });
    setEnvoi(false);
    if (resultat.conflit) {
      setErreur("Ce créneau vient d'être réservé. Choisissez-en un autre.");
      await chargerCreneaux(prestationId, varianteId, jour);
    } else if (resultat.error) {
      setErreur(resultat.error);
    } else {
      setCreee(
        `${jourCourtLabel(jour)} à ${heure}. ${
          email.trim()
            ? `Confirmation envoyée à ${email.trim()}.`
            : "Pas d'email : pensez à prévenir le client par téléphone."
        }`,
      );
    }
  }

  if (creee) {
    return (
      <Modal onClose={onClose} maxWidth="460px">
        <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
          Réservation créée
        </div>
        <div className="mt-1.5 font-serif text-[25px]">{nom.trim()}</div>
        <div
          role="status"
          className="mt-3 rounded-[10px] bg-sunflower/40 px-3.5 py-2.5 text-[12.5px] text-coffee"
        >
          ✓ {creee}
        </div>
        <div className="mt-5 flex">
          <button type="button" onClick={onClose} className={BOUTON_PRINCIPAL}>
            Fermer
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={onClose} maxWidth="520px">
      <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        Téléphone ou salon
      </div>
      <div className="mt-1.5 font-serif text-2xl">Nouvelle réservation</div>

      <form onSubmit={confirmer} className="mt-5 flex flex-col gap-3.5">
        <label className="block">
          <span className={ETIQUETTE}>Soin</span>
          <select
            required
            value={prestationId}
            onChange={(e) => changerSoin(e.target.value)}
            className={CHAMP}
          >
            <option value="">Choisir un soin…</option>
            {groupes.map((g) => (
              <optgroup key={g.id} label={g.categorie}>
                {g.soins.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.tarif ? `${s.nom} — ${s.tarif}` : s.nom}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {soin && aVariantes && (
          <label className="block">
            <span className={ETIQUETTE}>Variante</span>
            <select
              required
              value={varianteId}
              onChange={(e) => changerVariante(e.target.value)}
              className={CHAMP}
            >
              <option value="">Choisir une variante…</option>
              {soin.variantes.map((v) => (
                <option key={v.id} value={v.id}>
                  {`${v.nom} — ${v.tarif}`}
                </option>
              ))}
            </select>
          </label>
        )}

        <ChoixCreneau
          jour={jour}
          onJour={changerJour}
          min={aujourdhuiAParis()}
          heures={soinComplet ? heures : null}
          chargement={chargement}
          heure={heure}
          onHeure={setHeure}
          disabled={!soinComplet}
        />

        <label className="block">
          <span className={ETIQUETTE}>Nom du client</span>
          <input required value={nom} onChange={(e) => setNom(e.target.value)} className={CHAMP} />
        </label>
        <div className="grid gap-3.5 md:grid-cols-2">
          <label className="block">
            <span className={ETIQUETTE}>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={CHAMP}
            />
          </label>
          <label className="block">
            <span className={ETIQUETTE}>Téléphone</span>
            <input
              type="tel"
              value={telephone}
              onChange={(e) => setTelephone(e.target.value)}
              className={CHAMP}
            />
          </label>
        </div>
        <p className="text-[11.5px] leading-[1.5] text-taupe">
          Email ou téléphone, au moins l&apos;un des deux. Avec un email, le client reçoit la
          confirmation et l&apos;invitation agenda ; sans email, rien ne part.
        </p>

        {soinComplet && (
          <CodePromoAdmin
            key={cleSoin}
            prestationId={prestationId}
            varianteId={aVariantes ? varianteId : null}
            email={email}
            telephone={telephone}
            onChange={(valeur) => setCodePromo(valeur ? { pour: cleSoin, valeur } : null)}
            classeChamp={CHAMP}
          />
        )}

        {soin && soin.questions.length > 0 && (
          <fieldset>
            <legend className={ETIQUETTE}>Questionnaire (facultatif ici)</legend>
            <ChampsQuestionnaire
              questions={soin.questions}
              reponses={reponses}
              onChange={setReponses}
              contexte="admin"
            />
          </fieldset>
        )}

        {erreur && (
          <div
            role="alert"
            className="rounded-[10px] bg-brownred/10 px-3.5 py-2.5 text-[12.5px] text-brownred"
          >
            {erreur}
          </div>
        )}

        <div className="mt-1.5 flex gap-2.5">
          <button type="submit" disabled={envoi || !heure} className={BOUTON_PRINCIPAL}>
            {envoi ? "Enregistrement…" : "Créer la réservation"}
          </button>
          <button type="button" onClick={onClose} className={BOUTON_SECONDAIRE}>
            Annuler
          </button>
        </div>
      </form>
    </Modal>
  );
}
