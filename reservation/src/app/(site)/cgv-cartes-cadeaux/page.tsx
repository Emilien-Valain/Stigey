import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Conditions de vente des cartes cadeaux — Stigey",
};

// BROUILLON : texte à faire valider par la propriétaire avant la mise en ligne
// du paiement (voir docs/plans/cartes-cadeaux.md, « Hors plan »).
export default function CgvCartesCadeauxPage() {
  return (
    <main className="bg-ivory px-5 py-16 md:px-12 md:py-24">
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-[34px] font-normal md:text-5xl">
          Conditions de vente des cartes cadeaux
        </h1>
        <p className="mt-4 text-[13px] leading-[1.7] text-clay">
          Ces conditions s&apos;appliquent aux cartes cadeaux Stigey achetées sur ce site ou au
          salon, 20 rue de la Préfecture, 49100 Angers.
        </p>
        <div className="mt-8 flex flex-col gap-6 text-[14px] leading-[1.7] text-clay">
          <section>
            <h2 className="font-serif text-xl text-coffee">Ce que désigne la carte</h2>
            <p className="mt-1">
              Une carte cadeau désigne un soin précis, choisi à l&apos;achat, au prix payé ce
              jour-là. Elle porte un numéro unique. Le soin n&apos;est ni échangeable contre un
              autre soin ni convertible en argent. Si le tarif du soin change après l&apos;achat,
              la carte reste valable pour le soin acheté, sans supplément.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Validité</h2>
            <p className="mt-1">
              La carte est valable 6 mois à partir de la date d&apos;achat. La date de fin est
              inscrite sur la carte, et le rendez-vous doit avoir lieu au plus tard ce jour-là. Le
              salon peut, à sa discrétion, prolonger une carte. Passé cette date, la carte est
              perdue et ne donne lieu à aucun remboursement.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Prise de rendez-vous</h2>
            <p className="mt-1">
              Le rendez-vous se prend uniquement par téléphone au{" "}
              <a href="tel:+33665139569" className="font-bold text-coffee underline">
                06 65 13 95 69
              </a>
              , en donnant le numéro de la carte. Il ne peut pas être pris en ligne. Une carte sert
              pour un seul soin. Si le rendez-vous est annulé, la carte reste utilisable jusqu&apos;à
              sa date de fin. Un rendez-vous manqué sans prévenir consomme la carte.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Paiement et envoi</h2>
            <p className="mt-1">
              Le paiement en ligne est traité par Stripe. La carte est envoyée par e-mail à
              l&apos;acheteur, en PDF, une fois le paiement confirmé. Le reçu et la facture sont
              envoyés à la même adresse.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Droit de rétractation et remboursement</h2>
            <p className="mt-1">
              L&apos;acheteur dispose de 14 jours à partir de l&apos;achat pour se rétracter, à
              condition que la carte n&apos;ait pas été utilisée. Il suffit d&apos;en faire la
              demande au salon par téléphone ou par e-mail. Le remboursement est fait sur le moyen
              de paiement utilisé, au prix réellement payé : une carte achetée pendant une
              promotion est remboursée au prix réduit. Après ces 14 jours, ou une fois la carte
              utilisée, aucun remboursement n&apos;est possible.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Données personnelles</h2>
            <p className="mt-1">
              Les informations saisies servent uniquement à établir et envoyer la carte, puis à
              gérer le rendez-vous. Voir la{" "}
              <Link href="/confidentialite" className="font-bold text-coffee underline">
                politique de confidentialité
              </Link>
              .
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Prix</h2>
            <p className="mt-1">Prix en euros. TVA non applicable, art. 293 B du CGI.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
