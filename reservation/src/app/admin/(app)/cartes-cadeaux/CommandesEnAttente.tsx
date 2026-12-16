"use client";

import { useState } from "react";
import Modal from "@/components/admin/Modal";
import { BandeauEmailNonDelivre, type AlerteEmailUI } from "@/components/admin/EmailNonDelivre";
import { annulerCommandeCarte, renvoyerLienPaiement } from "@/lib/actions/commandes-cartes-admin";

// Commandes de carte en attente de paiement (ADR-0015) : le lien a été envoyé,
// la carte naîtra au paiement. Expirées comprises : « Renvoyer » les prolonge.
export type CommandeItem = {
  id: string;
  soin: string;
  prix: string;
  beneficiaire: string;
  offertPar: string;
  acheteur: string;
  acheteurEmail: string;
  acheteurTelephone: string;
  expiree: boolean;
  expireLe: string; // « 15 janvier 2027 »
  lienEnvoyeLe: string; // « 16 décembre à 14:32 », "" si jamais parti
  lien: string;
  emailsNonDelivres: AlerteEmailUI[];
};

const BOUTON_PRINCIPAL =
  "min-h-[48px] flex-1 rounded-full bg-sunflower px-4 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase disabled:bg-coffee/15 disabled:text-taupe";
const BOUTON_SECONDAIRE =
  "min-h-[48px] rounded-full bg-coffee/[0.07] px-5 text-[10.5px] font-bold tracking-[0.14em] text-coffee uppercase";

function statutLien(c: CommandeItem): string {
  if (c.expiree) return `Lien expiré le ${c.expireLe}`;
  return c.lienEnvoyeLe
    ? `Lien envoyé le ${c.lienEnvoyeLe}, valable jusqu'au ${c.expireLe}`
    : `Lien pas encore envoyé, valable jusqu'au ${c.expireLe}`;
}

// Copie le lien (pour l'envoyer par SMS, par exemple).
export function CopierLien({ lien, className }: { lien: string; className: string }) {
  const [copie, setCopie] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(lien);
        setCopie(true);
      }}
      className={className}
    >
      {copie ? "Lien copié ✓" : "Copier le lien"}
    </button>
  );
}

export default function CommandesEnAttente({
  commandes,
  ouverte,
  onOuvrir,
}: {
  commandes: CommandeItem[];
  ouverte: string | null;
  onOuvrir: (id: string | null) => void;
}) {
  const detail = commandes.find((c) => c.id === ouverte) ?? null;
  if (commandes.length === 0) return null;

  return (
    <section aria-labelledby="titre-attente" className="mt-5 rounded-[18px] bg-white p-4 md:p-5">
      <h2
        id="titre-attente"
        className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-brownred uppercase"
      >
        En attente de paiement ({commandes.length})
      </h2>
      <ul className="mt-2.5 flex flex-col">
        {commandes.map((c) => (
          <li key={c.id} className="border-t border-coffee/[0.07] first:border-t-0">
            <button
              type="button"
              onClick={() => onOuvrir(c.id)}
              className="flex w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-left"
            >
              <span>
                <span className="text-[14px] font-bold">{c.acheteur}</span>
                <span className="text-[12.5px] text-clay"> · {c.soin} · {c.prix}</span>
              </span>
              <span className={`text-[11.5px] ${c.expiree || c.emailsNonDelivres.length > 0 ? "font-bold text-brownred" : "text-taupe"}`}>
                {c.emailsNonDelivres.length > 0 ? "Email non délivré" : statutLien(c)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {detail && <CommandeModal key={detail.id} commande={detail} onClose={() => onOuvrir(null)} />}
    </section>
  );
}

type Panneau = "detail" | "renvoyer" | "annuler";

function CommandeModal({ commande, onClose }: { commande: CommandeItem; onClose: () => void }) {
  const [panneau, setPanneau] = useState<Panneau>("detail");
  const [email, setEmail] = useState(commande.acheteurEmail);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");

  async function executer(action: () => Promise<{ error?: string }>, succes: string, fermer = false) {
    setEnvoi(true);
    setErreur("");
    const resultat = await action();
    setEnvoi(false);
    if (resultat.error) {
      setErreur(resultat.error);
    } else if (fermer) {
      onClose();
    } else {
      setPanneau("detail");
      setInfo(succes);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="500px">
      <div className="font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase">
        Carte cadeau en attente de paiement
      </div>
      <div className="mt-1.5 font-serif text-[25px]">{commande.acheteur}</div>

      {panneau === "detail" && (
        <>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13.5px]">
            <dt className="text-taupe">Soin</dt>
            <dd>{`${commande.soin} · ${commande.prix}`}</dd>
            <dt className="text-taupe">Pour</dt>
            <dd>{commande.beneficiaire}</dd>
            <dt className="text-taupe">Offert par</dt>
            <dd>{commande.offertPar}</dd>
            <dt className="text-taupe">Email</dt>
            <dd className="break-all">{commande.acheteurEmail}</dd>
            <dt className="text-taupe">Téléphone</dt>
            <dd>{commande.acheteurTelephone || "—"}</dd>
            <dt className="text-taupe">Lien</dt>
            <dd className={commande.expiree ? "font-bold text-brownred" : ""}>{statutLien(commande)}</dd>
          </dl>
          <p className="mt-3 text-[12px] leading-[1.55] text-clay">
            La carte (numéro, PDF) sera créée et envoyée à l&apos;acheteur dès le paiement.
          </p>

          {commande.emailsNonDelivres.map((alerte) => (
            <BandeauEmailNonDelivre key={alerte.id} alerte={alerte} emailActuel={commande.acheteurEmail} />
          ))}

          {info && (
            <div role="status" className="mt-3 rounded-[10px] bg-sunflower/40 px-3.5 py-2.5 text-[12.5px] text-coffee">
              {info}
            </div>
          )}

          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={() => setPanneau("renvoyer")} className={BOUTON_PRINCIPAL}>
              Renvoyer le lien
            </button>
            <CopierLien lien={commande.lien} className={`${BOUTON_SECONDAIRE} flex-1`} />
            <button
              type="button"
              onClick={() => setPanneau("annuler")}
              className="min-h-[48px] flex-1 rounded-full border border-brownred/40 px-4 text-[10.5px] font-bold tracking-[0.14em] text-brownred uppercase"
            >
              Annuler la commande
            </button>
            <button type="button" onClick={onClose} className={`${BOUTON_SECONDAIRE} flex-1`}>
              Fermer
            </button>
          </div>
        </>
      )}

      {panneau === "renvoyer" && (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void executer(
              () => renvoyerLienPaiement(commande.id, email),
              `Lien renvoyé à ${email.trim()}, valable 30 jours.`,
            );
          }}
        >
          <label className="block">
            <span className="mb-1.5 block font-sans text-[9px] font-bold tracking-[0.18em] text-clay uppercase">
              Email de l&apos;acheteur
            </span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee"
            />
          </label>
          <p className="mt-2 text-[12px] text-clay">Le lien est prolongé de 30 jours.</p>
          {erreur && (
            <p role="alert" className="mt-2 text-[12.5px] text-brownred">
              {erreur}
            </p>
          )}
          <div className="mt-4 flex gap-2.5">
            <button type="submit" disabled={envoi} className={BOUTON_PRINCIPAL}>
              {envoi ? "Envoi…" : "Renvoyer"}
            </button>
            <button type="button" onClick={() => setPanneau("detail")} className={BOUTON_SECONDAIRE}>
              Retour
            </button>
          </div>
        </form>
      )}

      {panneau === "annuler" && (
        <div className="mt-4">
          <p className="text-[13.5px] leading-[1.6] text-clay">
            Le lien ne permettra plus de payer. Prévenez l&apos;acheteur si besoin.
          </p>
          {erreur && (
            <p role="alert" className="mt-2 text-[12.5px] text-brownred">
              {erreur}
            </p>
          )}
          <div className="mt-4 flex gap-2.5">
            <button
              type="button"
              disabled={envoi}
              onClick={() => void executer(() => annulerCommandeCarte(commande.id), "", true)}
              className="min-h-[48px] flex-1 rounded-full bg-brownred text-[10.5px] font-bold tracking-[0.14em] text-ivory uppercase"
            >
              Confirmer l&apos;annulation
            </button>
            <button type="button" onClick={() => setPanneau("detail")} className={BOUTON_SECONDAIRE}>
              Retour
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
