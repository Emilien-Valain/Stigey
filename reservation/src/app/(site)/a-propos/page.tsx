import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "À propos — Stigey",
  description: "La mission de la praticienne, le Head Spa, sa formation aux soins du cuir chevelu et sa spécialité cheveux texturés, et l'histoire du nom Stigey.",
};

export default function AProposPage() {
  return (
    <main>
      <section className="bg-coffee px-5 pt-8 pb-8 text-center md:grid md:grid-cols-[1fr_380px] md:items-center md:gap-[60px] md:px-12 md:pt-11 md:pb-[66px] md:text-left">
        <div>
          <div className="text-[9.5px] font-bold tracking-[0.26em] text-cottonrose uppercase md:text-[10px] md:tracking-[0.28em]">
            À propos
          </div>
          <h1 className="mt-3 font-serif text-[40px] leading-[1.06] font-normal text-ivory md:mt-[18px] md:text-[70px] md:leading-none">
            Le soin comme un <span className="text-cottonrose italic">savoir</span>.
          </h1>
          <p className="mx-auto mt-4 max-w-[440px] font-serif text-[18px] leading-[1.45] text-[#e0c9bb] md:mx-0 md:mt-7 md:max-w-[560px] md:text-[21px] md:leading-[1.5]">
            Ma mission est de vous accompagner vers une relation plus sereine avec vos cheveux, en
            prenant soin de votre cuir chevelu et de la santé de votre fibre capillaire.
          </p>
          <p className="mx-auto mt-3 max-w-[440px] text-[14px] leading-[1.7] text-sand md:mx-0 md:mt-4 md:max-w-[560px] md:text-base md:leading-[1.75]">
            À travers des soins personnalisés, le Head Spa et mon expertise des cheveux, je vous
            aide à mieux comprendre leurs besoins et à adopter une routine adaptée. Chaque
            rendez-vous est un moment d&apos;écoute, de douceur et de détente, sans jugement.
          </p>
        </div>
        <div className="relative mx-auto mt-6 h-[300px] w-full max-w-[380px] overflow-hidden rounded-t-[180px] rounded-b-[26px] md:mt-0 md:h-[500px] md:max-w-[380px] md:rounded-t-[260px] md:rounded-b-[30px]">
          <Image
            src="/images/portrait-praticienne-salon.jpg"
            alt="La praticienne Stigey"
            fill
            sizes="(min-width: 768px) 380px, 90vw"
            className="object-cover object-[50%_20%]"
            priority
          />
        </div>
      </section>

      <section className="rounded-t-[44px] bg-ivory px-5 py-8 md:rounded-t-[60px] md:grid md:grid-cols-[1.2fr_1fr] md:gap-[60px] md:px-12 md:py-[60px]">
        <div className="text-[14px] leading-[1.7] text-clay md:text-base md:leading-[1.8]">
          <p>
            Diplômée en coiffure, certifiée en santé capillaire avec une spécialisation en
            cheveux texturés et formée au Head Spa, j&apos;ai choisi de placer la connaissance
            du cheveu au cœur de mon approche.
          </p>
          <p className="mt-3.5 md:mt-[18px]">
            STIGEY est un espace où l&apos;on prend le temps d&apos;observer, de comprendre et
            de transmettre.
          </p>
          <p className="mt-3.5 md:mt-[18px]">
            Parce que prendre soin de ses cheveux ne devrait jamais rimer avec douleur. Ici, je
            veux faire une place à la douceur.
          </p>
        </div>
        <div className="mt-6 flex flex-col gap-3 md:mt-0 md:gap-3.5">
          {[
            {
              label: "Diplôme",
              value: "Coiffeuse diplômée",
              texte: "formée au Head Spa et à la santé capillaire",
            },
            {
              label: "Expertise",
              value: "Santé capillaire & cheveux texturés",
              texte:
                "Formation spécialisée en santé capillaire, avec une approche adaptée aux différentes textures de cheveux.",
            },
            {
              label: "Formation",
              value: "Head Spa & soins du cuir chevelu",
              texte: "Formation dédiée aux protocoles de soin et au bien-être du cuir chevelu.",
            },
            {
              label: "Approche",
              value: "Observer · Comprendre · Prendre soin",
              texte:
                "Diagnostic, soins adaptés et accompagnement personnalisé pour construire une routine cohérente avec les besoins du cheveu.",
            },
          ].map((item) => (
            <div key={item.label} className="rounded-[22px] bg-white px-5 py-[18px] md:px-[26px] md:py-[22px]">
              <div className="text-[10px] font-bold tracking-[0.16em] text-brownred uppercase md:tracking-[0.18em]">
                {item.label}
              </div>
              <div className="mt-1.5 font-serif text-[19px] md:mt-2 md:text-[22px]">
                {item.value}
              </div>
              <p className="mt-1.5 text-[13px] leading-[1.6] text-clay">{item.texte}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-ivory px-5 pb-8 md:px-12 md:pb-[70px]">
        <div className="overflow-hidden rounded-[30px] bg-coffee text-ivory md:grid md:grid-cols-[1fr_380px] md:rounded-[40px]">
          <div className="relative h-[210px] md:order-2 md:h-full md:min-h-[340px]">
            <Image
              src="/images/salon-massage-rose.jpg"
              alt="Massage du cuir chevelu pendant un Head Spa"
              fill
              sizes="(min-width: 768px) 380px, 100vw"
              className="object-cover"
            />
          </div>
          <div className="p-[22px] md:order-1 md:p-[52px]">
            <div className="text-[9.5px] font-bold tracking-[0.22em] text-cottonrose uppercase md:text-[10px] md:tracking-[0.24em]">
              Qu&apos;est-ce qu&apos;un Head Spa ?
            </div>
            <h2 className="mt-2.5 font-serif text-[27px] leading-[1.1] font-normal text-ivory md:mt-4 md:text-[44px] md:leading-[1.08]">
              Head Spa <span className="text-cottonrose italic">Expérience</span>
            </h2>
            <div className="mt-2.5 space-y-3 text-[13.5px] leading-[1.7] text-[#e0c9bb] md:mt-[18px] md:space-y-4 md:text-[15px] md:leading-[1.8]">
              <p>Une parenthèse de soin et de détente où chaque détail est pensé pour vous.</p>
              <p>
                Soins du cuir chevelu personnalisés, massages enveloppants et douceur de
                l&apos;eau : choisissez votre expérience Head Spa, du soin relaxation profonde
                au soin expérience beauté complète.
              </p>
            </div>
            <Link
              href="/prestations"
              className="mt-5 inline-block rounded-full bg-cottonrose px-7 py-3.5 font-sans text-[11px] font-bold tracking-[0.14em] text-coffee uppercase transition-all duration-200 hover:brightness-105 active:scale-[0.97] md:mt-7"
            >
              Découvrir les soins
            </Link>
          </div>
        </div>
      </section>

      <section className="bg-ivory px-5 pb-8 md:px-12 md:pb-[70px]">
        <div className="mx-auto max-w-[720px] text-center">
          <div className="text-[9.5px] font-bold tracking-[0.22em] text-brownred uppercase md:text-[10px] md:tracking-[0.24em]">
            Un héritage, un savoir-faire
          </div>
          <div className="mt-4 space-y-3.5 text-[14px] leading-[1.7] text-clay md:text-base md:leading-[1.8]">
            <p>
              Le cauri est un petit coquillage qui, au fil des époques, a porté une histoire
              africaine riche, profonde et puissante.
            </p>
            <p>
              À l&apos;image du cauri, STIGEY souhaite être un lieu de transmission et de partage
              autour du cheveu : un espace où les connaissances se transmettent, où chacun peut
              apprendre à mieux comprendre ses cheveux et en prendre soin, quelle que soit son
              histoire, son origine ou sa texture.
            </p>
            <p>
              Parce que prendre soin de ses cheveux, c&apos;est aussi apprendre à les connaître.
            </p>
          </div>
        </div>
      </section>

      <section className="bg-ivory px-5 pb-8 md:px-12 md:pb-[70px]">
        <div className="overflow-hidden rounded-[30px] bg-brownred text-ivory md:grid md:grid-cols-[380px_1fr] md:rounded-[40px]">
          <div className="relative h-[210px] md:h-full md:min-h-[360px]">
            <Image
              src="/images/main-cauris.jpg"
              alt="Un cauris tenu dans la main"
              fill
              sizes="(min-width: 768px) 380px, 100vw"
              className="object-cover"
              priority
            />
          </div>
          <div className="p-[22px] md:p-[52px]">
            <div className="text-[9.5px] font-bold tracking-[0.22em] text-cottonrose uppercase md:text-[10px] md:tracking-[0.24em]">
              Le nom
            </div>
            <h2 className="mt-2.5 font-serif text-[27px] leading-[1.1] font-normal text-ivory md:mt-4 md:text-[44px] md:leading-[1.08]">
              Pourquoi STIGEY
            </h2>
            <div className="mt-2.5 space-y-3 text-[13.5px] leading-[1.7] text-[#f3d4cf] md:mt-[18px] md:space-y-4 md:text-[15px] md:leading-[1.8]">
              <p>
                STIGEY est le prénom qu&apos;on m&apos;a donné en Éthiopie, mon pays d&apos;origine.
                J&apos;en ai fait le nom de ma marque parce qu&apos;il porte mes racines.
              </p>
              <p>
                Mon logo est un cauri. Ce coquillage accompagne depuis des siècles les arts et les
                parures africaines, comme symbole de richesse, de beauté et de transmission. Il a
                toujours servi à élever la beauté africaine.
              </p>
              <p>
                <strong className="font-semibold text-ivory">Ma conviction</strong> : le cheveu
                crépu manque de transmission. On lui a trop peu transmis d&apos;informations, de
                savoirs, de repères. C&apos;est pour ça qu&apos;il est si souvent difficile à
                sublimer.
              </p>
              <p>
                STIGEY est ma façon de transmettre. Comprendre votre cheveu, vous donner les clés
                pour en révéler toute la richesse.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-ivory px-5 pb-9 md:px-12 md:pb-20">
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-4">
          {[
            ["/images/salon-piece-jour.jpg", "Le salon en journée"],
            ["/images/salon-tableau-bougies.jpg", "Ambiance tamisée, bougies"],
            ["/images/salon-cabine-neon.jpg", "La cabine de head spa"],
            ["/images/produits-jaune.jpg", "Les soins Stigey"],
          ].map(([src, alt]) => (
            <div key={src} className="relative h-[130px] overflow-hidden rounded-[18px] md:h-[230px] md:rounded-[22px]">
              <Image src={src} alt={alt} fill sizes="(min-width: 768px) 23vw, 50vw" className="object-cover" />
            </div>
          ))}
        </div>
        <p className="mt-3 text-center text-[11px] tracking-[0.04em] text-taupe md:mt-4 md:text-xs md:tracking-[0.06em]">
          Le lieu, à Angers — à 3 min à pied de la gare.
        </p>
      </section>
    </main>
  );
}
