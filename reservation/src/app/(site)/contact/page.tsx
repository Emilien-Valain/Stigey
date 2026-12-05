import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact — Stigey",
  description: "Adresse, téléphone, horaires et accès du head spa Stigey, à Angers.",
};

const HORAIRES = [
  { jours: "Lundi", heures: "14 h — 21 h" },
  { jours: "Mardi — vendredi", heures: "10 h — 19 h" },
  { jours: "Samedi", heures: "10 h — 15 h" },
  { jours: "Dimanche", heures: "Fermé" },
];

export default function ContactPage() {
  return (
    <main>
      <section className="bg-coffee px-5 pt-8 pb-8 text-center md:grid md:grid-cols-2 md:items-center md:gap-[60px] md:px-12 md:pt-11 md:pb-[66px] md:text-left">
        <div>
          <div className="text-[9.5px] font-bold tracking-[0.26em] text-cottonrose uppercase md:text-[10px] md:tracking-[0.28em]">
            Contact
          </div>
          <h1 className="mt-3 font-serif text-[40px] leading-[1.06] font-normal text-ivory md:mt-[18px] md:text-[70px] md:leading-none">
            On se voit <span className="text-cottonrose italic">bientôt</span> ?
          </h1>
          <p className="mx-auto mt-3.5 max-w-[460px] text-[14.5px] leading-[1.65] text-sand md:hidden">
            La réservation se fait en ligne. Pour toute question avant de venir, écrivez-moi
            — je réponds moi-même.
          </p>
          <p className="mt-[22px] hidden max-w-[460px] text-base leading-[1.75] text-sand md:block">
            La réservation se fait en ligne, 24 h / 24. Pour toute question avant de venir,
            écrivez-moi — je réponds moi-même.
          </p>
          <div className="mt-6 flex flex-col gap-2.5 md:mt-8 md:flex-row md:gap-3.5">
            <Link
              href="/reservation"
              className="rounded-full bg-sunflower px-8 py-[17px] text-center font-sans text-sm font-bold text-coffee transition-all duration-200 hover:brightness-105 hover:shadow-[0_10px_26px_-10px_rgba(241,191,83,0.65)] active:scale-[0.97] md:px-9 md:py-[18px]"
            >
              Réserver un soin
            </Link>
            <a
              href="https://instagram.com/stigey.headspa"
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-ivory/35 px-8 py-[15px] text-center font-sans text-xs font-bold tracking-[0.14em] text-ivory no-underline uppercase transition-colors duration-200 hover:border-ivory/60 hover:bg-ivory/10 md:px-[30px] md:py-[17px] md:text-[11px] md:tracking-[0.16em]"
            >
              Écrire sur Instagram
            </a>
          </div>
        </div>
        <div className="relative mt-6 h-[150px] overflow-hidden rounded-[22px] md:mt-0 md:h-[420px] md:rounded-[30px]">
          {/* Carte OSM désaturée et réchauffée pour coller à la palette ; le marqueur est
              dessiné par-dessus (la bbox est centrée sur l'adresse). */}
          <iframe
            src="https://www.openstreetmap.org/export/embed.html?bbox=-0.5592%2C47.4638%2C-0.5512%2C47.4680&layer=mapnik"
            title="Plan d'accès — 20 rue de la Préfecture, 49100 Angers"
            loading="lazy"
            className="absolute inset-0 h-full w-full border-0 [filter:grayscale(1)_sepia(0.3)_contrast(0.85)_brightness(1.06)]"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brownred ring-4 ring-ivory shadow-[0_0_0_10px_rgba(241,191,193,0.55)]"
          />
          <a
            href="https://www.google.com/maps/dir/?api=1&destination=20+rue+de+la+Pr%C3%A9fecture+49100+Angers"
            target="_blank"
            rel="noreferrer"
            className="absolute top-3.5 left-3.5 rounded-full bg-coffee/75 px-[11px] py-[7px] font-sans text-[10px] font-bold tracking-[0.14em] text-ivory no-underline uppercase transition-colors duration-200 hover:bg-coffee md:top-[22px] md:left-[22px] md:px-4 md:py-2.5 md:text-[10px] md:tracking-[0.16em]"
          >
            Itinéraire →
          </a>
        </div>
      </section>

      <section className="rounded-t-[44px] bg-ivory px-5 py-8 md:rounded-t-[60px] md:px-12 md:py-[60px]">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-5">
          <div className="rounded-[22px] bg-white p-5 md:rounded-[26px] md:p-8">
            <div className="text-[10px] font-bold tracking-[0.18em] text-brownred uppercase">
              Adresse
            </div>
            <p className="mt-2 font-serif text-xl leading-[1.35] md:mt-3 md:text-[26px]">
              20 rue de la Préfecture
            </p>
            <p className="mt-2 text-[12.5px] leading-[1.6] text-clay md:mt-3 md:text-[13.5px] md:leading-[1.7]">
              49100 Angers
            </p>
          </div>
          <div className="rounded-[22px] bg-white p-5 md:rounded-[26px] md:p-8">
            <div className="text-[10px] font-bold tracking-[0.18em] text-brownred uppercase">
              Téléphone
            </div>
            <p className="mt-2 font-serif text-xl md:mt-3 md:text-[26px]">06 65 13 95 69</p>
            <p className="mt-2 text-[12.5px] text-clay md:hidden">
              Uniquement sur rendez-vous.
            </p>
            <p className="mt-3 hidden text-[13.5px] text-clay md:block">
              Uniquement sur rendez-vous. Si je suis en soin, laissez un message.
            </p>
          </div>
          <div className="rounded-[22px] bg-white p-5 md:rounded-[26px] md:p-8">
            <div className="text-[10px] font-bold tracking-[0.18em] text-brownred uppercase">
              Horaires
            </div>
            <div className="mt-2.5 flex flex-col gap-1.5 text-[13.5px] text-clay md:mt-3.5 md:gap-2 md:text-sm">
              {HORAIRES.map((h) => (
                <div key={h.jours} className="flex justify-between">
                  <span>{h.jours}</span>
                  <span className={h.heures === "Fermé" ? "" : "font-bold text-coffee"}>
                    {h.heures}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
