import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { getCommandeParJeton } from "@/lib/data/commandes-cartes";
import { dureeLabel, prixLabel } from "@/lib/format";
import PaiementCommande from "./PaiementCommande";

export const metadata: Metadata = {
  title: "Payer votre carte cadeau — Stigey",
  robots: { index: false },
};

const TEXTE = "text-[15px] leading-[1.7] text-clay md:text-base md:leading-[1.75]";

// Lien de paiement d'une carte commandée au salon (ADR-0015). Le jeton est le
// seul justificatif : inconnu -> 404. Payée, annulée ou expirée : page claire,
// sans bouton. La carte (numéro, PDF) n'existe qu'après le paiement.
export default async function PayerCommandePage({ params }: { params: Promise<{ jeton: string }> }) {
  if (!venteEnLigneOuverte()) notFound();
  const { jeton } = await params;
  const commande = await getCommandeParJeton(jeton);
  if (!commande) notFound();

  return (
    <main>
      <section className="bg-coffee px-5 pt-8 pb-6 text-center md:px-12 md:pt-11 md:pb-14 md:text-left">
        <h1 className="font-serif text-[38px] leading-[1.06] font-normal text-ivory md:text-[62px] md:leading-none">
          Votre carte <span className="text-cottonrose italic">cadeau</span>.
        </h1>
      </section>

      <div className="rounded-t-[44px] bg-ivory px-5 py-[30px] md:rounded-t-[60px] md:px-12 md:py-[58px]">
        <div className="max-w-[620px]">
          {commande.etat === "en_attente" && (
            <>
              <p className={TEXTE}>
                Bonjour {commande.acheteurNom.split(" ")[0]}, voici la carte cadeau commandée au
                salon. Dès le paiement reçu, elle vous arrive par e-mail en PDF, prête à imprimer ou
                à transmettre.
              </p>
              <div className="mt-6 rounded-3xl bg-white p-[22px] md:p-[30px]">
                <div className="font-serif text-xl leading-[1.2] md:text-[26px]">{commande.soinNom}</div>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[14px]">
                  <dt className="text-clay">Durée</dt>
                  <dd>{dureeLabel(commande.dureeMinutes)}</dd>
                  <dt className="text-clay">Pour</dt>
                  <dd>{commande.beneficiaireNom}</dd>
                  <dt className="text-clay">Offert par</dt>
                  <dd>{commande.offertPar}</dd>
                </dl>
                <div className="mt-4 font-serif text-[28px] text-brownred">
                  {prixLabel(commande.prixCentimes)}
                  {commande.prixInitialCentimes !== null && (
                    <span className="ml-2 align-middle font-sans text-[14px] text-clay line-through">
                      {prixLabel(commande.prixInitialCentimes)}
                    </span>
                  )}
                </div>
                <PaiementCommande jeton={commande.jeton} prix={prixLabel(commande.prixCentimes)} />
              </div>
            </>
          )}

          {commande.etat === "payee" && (
            <>
              <h2 className="font-serif text-[26px] leading-[1.2] font-normal md:text-[32px]">
                Cette carte est déjà payée.
              </h2>
              <p className={`mt-3 ${TEXTE}`}>
                La carte cadeau a été envoyée par e-mail. Pas reçue ? Regardez dans les indésirables,
                puis appelez le salon.
              </p>
            </>
          )}

          {(commande.etat === "expiree" || commande.etat === "annulee") && (
            <>
              <h2 className="font-serif text-[26px] leading-[1.2] font-normal md:text-[32px]">
                Ce lien n&apos;est plus valable.
              </h2>
              <p className={`mt-3 ${TEXTE}`}>
                {commande.etat === "expiree"
                  ? "Le délai de paiement est dépassé."
                  : "Cette commande a été annulée."}{" "}
                Appelez le salon pour recevoir un nouveau lien.
              </p>
            </>
          )}

          <div className="mt-7 rounded-3xl bg-white p-[22px] md:mt-9 md:p-[30px]">
            <h3 className="font-serif text-xl md:text-[22px]">Une question ?</h3>
            <a
              href="tel:+33665139569"
              className="mt-2 inline-block font-serif text-[26px] text-brownred transition-colors duration-200 hover:text-coffee"
            >
              06 65 13 95 69
            </a>
            <p className="mt-1 text-[12.5px] text-clay">20 rue de la Préfecture, 49100 Angers</p>
          </div>

          <Link
            href="/"
            className="mt-7 inline-block rounded-full border border-coffee/25 px-7 py-3.5 text-center font-sans text-[11px] font-bold tracking-[0.14em] text-coffee uppercase transition-colors duration-200 hover:border-coffee/50 hover:bg-coffee/5"
          >
            Retour à l&apos;accueil
          </Link>
        </div>
      </div>
    </main>
  );
}
