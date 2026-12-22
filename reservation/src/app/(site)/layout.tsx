import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";
import { urlBoutique } from "@/lib/boutique";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header carteCadeau={venteEnLigneOuverte()} boutique={urlBoutique()} />
      {children}
      <Footer carteCadeau={venteEnLigneOuverte()} boutique={urlBoutique()} />
    </>
  );
}
