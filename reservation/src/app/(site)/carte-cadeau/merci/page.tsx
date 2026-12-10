import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { carteDeLaSession, type StatutCarteDeLaSession } from "@/lib/carte-cadeau/carte-de-la-session";
import TelechargementCarte from "./TelechargementCarte";

export const metadata: Metadata = {
  title: "Merci — Carte cadeau Stigey",
  robots: { index: false },
};

// Page de retour de Stripe Checkout (success_url). La carte n'existe qu'une
// fois le webhook reçu (ADR-0011) : le bouton de téléchargement attend qu'elle
// soit créée (voir carteDeLaSession). Sans session valide, seul le texte reste.
export default async function CarteCadeauMerciPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string | string[] }>;
}) {
  if (!venteEnLigneOuverte()) notFound();
  const { session_id } = await searchParams;
  const sessionId = typeof session_id === "string" ? session_id : null;
  let statut: StatutCarteDeLaSession = "indisponible";
  try {
    statut = (await carteDeLaSession(sessionId)).statut;
  } catch (erreur) {
    console.error("[carte-cadeau] page merci : carte de la session illisible", erreur);
  }

  return (
    <main>
      <section className="bg-coffee px-5 pt-8 pb-6 text-center md:px-12 md:pt-11 md:pb-14 md:text-left">
        <h1 className="font-serif text-[38px] leading-[1.06] font-normal text-ivory md:text-[62px] md:leading-none">
          Merci, c&apos;est <span className="text-cottonrose italic">offert</span>.
        </h1>
      </section>

      <div className="rounded-t-[44px] bg-ivory px-5 py-[30px] md:rounded-t-[60px] md:px-12 md:py-[58px]">
        <div className="max-w-[620px]">
          <h2 className="font-serif text-[26px] leading-[1.2] font-normal md:text-[32px]">
            Paiement reçu.
          </h2>
          <p className="mt-3 text-[15px] leading-[1.7] text-clay md:text-base md:leading-[1.75]">
            La carte cadeau arrive par e-mail dans quelques minutes, en PDF, prête à imprimer ou à
            transférer. Vous recevez aussi le reçu et la facture du paiement.
          </p>
          <p className="mt-3 text-[15px] leading-[1.7] text-clay md:text-base md:leading-[1.75]">
            Pas d&apos;e-mail d&apos;ici une heure ? Pensez à regarder dans les indésirables, puis
            appelez le salon.
          </p>

          <TelechargementCarte sessionId={sessionId} statutInitial={statut} />

          <div className="mt-7 rounded-3xl bg-white p-[22px] md:mt-9 md:p-[30px]">
            <h3 className="font-serif text-xl md:text-[22px]">Pour prendre rendez-vous</h3>
            <p className="mt-2 text-[14px] leading-[1.65] text-clay">
              La personne qui reçoit la carte appelle le salon, avec le numéro inscrit sur la
              carte. Elle est valable 6 mois.
            </p>
            <a
              href="tel:+33665139569"
              className="mt-3 inline-block font-serif text-[26px] text-brownred transition-colors duration-200 hover:text-coffee"
            >
              06 65 13 95 69
            </a>
            <p className="mt-1 text-[12.5px] text-clay">20 rue de la Préfecture, 49100 Angers</p>
          </div>

          <div className="mt-7 flex flex-col gap-2.5 md:flex-row">
            <Link
              href="/"
              className="rounded-full bg-coffee px-8 py-4 text-center font-sans text-[11px] font-bold tracking-[0.14em] text-ivory uppercase transition-all duration-200 hover:brightness-125 active:scale-[0.98]"
            >
              Retour à l&apos;accueil
            </Link>
            <Link
              href="/carte-cadeau"
              className="rounded-full border border-coffee/25 px-7 py-3.5 text-center font-sans text-[11px] font-bold tracking-[0.14em] text-coffee uppercase transition-colors duration-200 hover:border-coffee/50 hover:bg-coffee/5"
            >
              Offrir une autre carte
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
