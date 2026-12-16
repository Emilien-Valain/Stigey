"use client";

import { useState } from "react";
import { marquerEmailTraite, renvoyerEmailNonDelivre } from "@/lib/actions/emails-non-delivres-admin";

// Email client refusé par sa messagerie (ADR-0015), tel que l'admin l'affiche.
export type AlerteEmailUI = {
  id: string;
  // « L'email de confirmation »
  email: string;
  // « la confirmation » (bouton « Renvoyer la confirmation »)
  renvoi: string;
  adresse: string;
  raison: string;
  temporaire: boolean;
  survenuLe: string; // « 12 décembre à 14:32 »
};

const BOUTON =
  "min-h-[44px] flex-1 rounded-full px-4 text-[10px] font-bold tracking-[0.14em] uppercase disabled:opacity-50";

// Bandeau rouge de la fiche (Réservation, Carte cadeau) : corriger l'adresse
// et renvoyer, ou marquer comme traité (client prévenu autrement).
export function BandeauEmailNonDelivre({
  alerte,
  emailActuel,
}: {
  alerte: AlerteEmailUI;
  emailActuel: string;
}) {
  const [email, setEmail] = useState(emailActuel || alerte.adresse);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");

  async function executer(action: () => Promise<{ error?: string }>) {
    setEnvoi(true);
    setErreur("");
    const resultat = await action();
    setEnvoi(false);
    if (resultat.error) setErreur(resultat.error);
  }

  return (
    <div role="alert" className="mt-4 rounded-[14px] border border-brownred/30 bg-brownred/[0.06] p-4">
      <div className="text-[13.5px] font-bold text-brownred">
        {alerte.email} n&apos;est pas arrivé
      </div>
      <p className="mt-1 text-[12.5px] leading-[1.55] text-coffee">
        Refusé par la messagerie de {alerte.adresse} le {alerte.survenuLe}.{" "}
        {alerte.temporaire
          ? "Filtre anti-spam ou boîte pleine : l'adresse est sans doute valide."
          : "L'adresse semble ne pas exister : demandez la bonne adresse au client."}
      </p>
      {alerte.raison && (
        <p className="mt-1 text-[11px] break-all text-clay">Réponse du serveur : {alerte.raison}</p>
      )}
      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void executer(() => renvoyerEmailNonDelivre(alerte.id, email));
        }}
      >
        <label className="block">
          <span className="mb-1 block font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase">
            Adresse email
          </span>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3 text-sm text-coffee"
          />
        </label>
        {erreur && (
          <p role="alert" className="mt-2 text-[12.5px] text-brownred">
            {erreur}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="submit" disabled={envoi} className={`${BOUTON} bg-brownred text-ivory`}>
            Renvoyer {alerte.renvoi}
          </button>
          <button
            type="button"
            disabled={envoi}
            onClick={() => void executer(() => marquerEmailTraite(alerte.id))}
            className={`${BOUTON} bg-coffee/[0.07] text-coffee`}
          >
            Marquer comme traité
          </button>
        </div>
      </form>
    </div>
  );
}

// En haut d'une liste : les fiches dont un email n'est pas arrivé.
export function CompteurEmailsNonDelivres({
  elements,
  onOuvrir,
}: {
  elements: { id: string; nom: string }[];
  onOuvrir: (id: string) => void;
}) {
  if (elements.length === 0) return null;
  return (
    <div role="alert" className="mt-5 rounded-[18px] border border-brownred/30 bg-brownred/[0.06] p-4">
      <div className="text-[13.5px] font-bold text-brownred">
        {elements.length === 1 ? "1 email non délivré" : `${elements.length} emails non délivrés`}
      </div>
      <p className="mt-1 text-[12.5px] text-coffee">
        Prévenez ces clients par téléphone, puis renvoyez l&apos;email depuis leur fiche.
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {elements.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => onOuvrir(e.id)}
            className="min-h-[40px] rounded-full bg-white px-4 text-[12.5px] text-coffee underline"
          >
            {e.nom}
          </button>
        ))}
      </div>
    </div>
  );
}
