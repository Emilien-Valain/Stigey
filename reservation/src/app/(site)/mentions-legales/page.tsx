import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Mentions légales — Stigey",
};

export default function MentionsLegalesPage() {
  return (
    <main className="bg-ivory px-5 py-16 md:px-12 md:py-24">
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-[34px] font-normal md:text-5xl">Mentions légales</h1>
        <div className="mt-8 flex flex-col gap-6 text-[14px] leading-[1.7] text-clay">
          <section>
            <h2 className="font-serif text-xl text-coffee">Éditeur du site</h2>
            <p className="mt-1">
              Léa Robineau, entrepreneur individuel (micro-entreprise), exerçant sous le nom
              commercial Stigey.
              <br />
              20 rue de la Préfecture, 49100 Angers, France
              <br />
              SIREN : 132 575 994
              <br />
              TVA non applicable, art. 293 B du CGI.
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Directrice de la publication</h2>
            <p className="mt-1">Léa Robineau</p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Hébergement</h2>
            <p className="mt-1">
              Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis —{" "}
              <a href="https://vercel.com" className="underline">
                vercel.com
              </a>
            </p>
          </section>
          <section>
            <h2 className="font-serif text-xl text-coffee">Contact</h2>
            <p className="mt-1">
              20 rue de la Préfecture, 49100 Angers — 06 65 13 95 69 —{" "}
              <a href="mailto:contact@stigey.com" className="underline">
                contact@stigey.com
              </a>
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
