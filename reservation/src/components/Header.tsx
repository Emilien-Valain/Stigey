"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState } from "react";

const NAV = [
  { href: "/prestations", label: "Les soins" },
  { href: "/carte-cadeau", label: "Carte cadeau" },
  { href: "/a-propos", label: "À propos" },
  { href: "/contact", label: "Contact" },
];

// `carteCadeau` : achat en ligne ouvert (venteEnLigneOuverte, lu par le layout).
// `boutique` : adresse de la Boutique en ligne (urlBoutique), null tant qu'elle n'est pas ouverte.
export default function Header({
  carteCadeau = true,
  boutique = null,
}: {
  carteCadeau?: boolean;
  boutique?: string | null;
}) {
  const pathname = usePathname();
  const [ouvert, setOuvert] = useState(false);
  const nav = carteCadeau ? NAV : NAV.filter((item) => item.href !== "/carte-cadeau");

  return (
    <header className="sticky top-0 z-50 bg-coffee/90 backdrop-blur-md">
      <div className="flex items-center justify-between px-5 py-4 md:px-12 md:py-5">
        <Link href="/" className="block transition-opacity duration-200 hover:opacity-80">
          <Image
            src="/images/STIGEY_White.png"
            alt="Stigey"
            width={1938}
            height={460}
            className="h-4 w-auto md:h-4"
            priority
          />
        </Link>

        <nav className="hidden items-center gap-7 md:flex">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`font-sans text-[13px] font-bold tracking-[0.14em] uppercase transition-colors duration-200 ${
                pathname === item.href ? "text-sunflower" : "text-sand hover:text-ivory"
              }`}
            >
              {item.label}
            </Link>
          ))}
          {boutique && (
            <a
              href={boutique}
              className="font-sans text-[13px] font-bold tracking-[0.14em] text-sand uppercase transition-colors duration-200 hover:text-ivory"
            >
              Boutique
            </a>
          )}
          <Link
            href="/reservation"
            className="rounded-full bg-sunflower px-6 py-3 font-sans text-[12.5px] font-bold tracking-[0.04em] text-coffee transition-all duration-200 hover:brightness-105 hover:shadow-[0_8px_20px_-8px_rgba(241,191,83,0.7)] active:scale-[0.96]"
          >
            Réserver
          </Link>
        </nav>

        <div className="flex items-center gap-3 md:hidden">
          <Link
            href="/reservation"
            onClick={() => setOuvert(false)}
            className="rounded-full bg-sunflower px-[18px] py-[11px] font-sans text-xs font-bold tracking-[0.04em] text-coffee transition-all duration-200 active:scale-[0.96]"
          >
            Réserver
          </Link>
          <button
            type="button"
            onClick={() => setOuvert((o) => !o)}
            aria-expanded={ouvert}
            aria-controls="menu-mobile"
            aria-label={ouvert ? "Fermer le menu" : "Ouvrir le menu"}
            className="flex h-10 w-10 flex-col items-center justify-center gap-[5px] rounded-full text-sand active:bg-ivory/10"
          >
            <span
              className={`block h-[1.5px] w-5 bg-current transition-transform duration-200 ${ouvert ? "translate-y-[6.5px] rotate-45" : ""}`}
            />
            <span
              className={`block h-[1.5px] w-5 bg-current transition-opacity duration-200 ${ouvert ? "opacity-0" : ""}`}
            />
            <span
              className={`block h-[1.5px] w-5 bg-current transition-transform duration-200 ${ouvert ? "-translate-y-[6.5px] -rotate-45" : ""}`}
            />
          </button>
        </div>
      </div>

      {ouvert && (
        <nav id="menu-mobile" className="border-t border-ivory/10 px-5 pt-2 pb-6 md:hidden">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOuvert(false)}
              className={`block border-b border-ivory/10 py-4 font-sans text-[13px] font-bold tracking-[0.14em] uppercase ${
                pathname === item.href ? "text-sunflower" : "text-sand active:text-ivory"
              }`}
            >
              {item.label}
            </Link>
          ))}
          {boutique && (
            <a
              href={boutique}
              className="block border-b border-ivory/10 py-4 font-sans text-[13px] font-bold tracking-[0.14em] text-sand uppercase active:text-ivory"
            >
              Boutique
            </a>
          )}
        </nav>
      )}
    </header>
  );
}
