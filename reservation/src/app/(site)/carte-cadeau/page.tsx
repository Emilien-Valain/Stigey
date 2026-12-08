import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { getCategories, getPrestations } from "@/lib/data/prestations";
import FormulaireCarteCadeau from "./FormulaireCarteCadeau";

export const metadata: Metadata = {
  title: "Carte cadeau — Stigey",
  description:
    "Offrez un soin du cuir chevelu chez Stigey : choisissez le soin, payez en ligne, la carte cadeau arrive par e-mail.",
};

export default async function CarteCadeauPage({
  searchParams,
}: {
  searchParams: Promise<{ prestation?: string | string[] }>;
}) {
  if (!venteEnLigneOuverte()) notFound();
  const { prestation } = await searchParams;
  const [categories, prestations] = await Promise.all([getCategories(), getPrestations()]);
  // Voir CONTEXT.md : Offrable. Les autres soins restent réservables, pas offrables.
  const offrables = prestations.filter((p) => p.offrable);

  return (
    <main>
      <section className="bg-coffee px-5 pt-8 pb-6 md:px-12 md:pt-11 md:pb-14">
        <div className="text-center md:flex md:items-end md:justify-between md:gap-[50px] md:text-left">
          <h1 className="font-serif text-[38px] leading-[1.06] font-normal text-ivory md:text-[62px] md:leading-none">
            Offrez un <span className="text-cottonrose italic">soin</span>.
          </h1>
          <p className="mx-auto mt-3.5 max-w-[400px] text-[14.5px] leading-[1.7] text-sand md:mx-0 md:mt-0 md:text-[15px] md:leading-[1.75]">
            Vous choisissez le soin, vous payez en ligne, et la carte cadeau arrive dans votre
            boîte mail, prête à offrir.
          </p>
        </div>
      </section>

      <div className="rounded-t-[44px] bg-ivory md:rounded-t-[60px]">
        <FormulaireCarteCadeau
          categories={categories}
          prestations={offrables}
          prestationInitialeId={typeof prestation === "string" ? prestation : undefined}
        />
      </div>
    </main>
  );
}
