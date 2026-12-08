import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { venteEnLigneOuverte } from "@/lib/vente-en-ligne";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header carteCadeau={venteEnLigneOuverte()} />
      {children}
      <Footer carteCadeau={venteEnLigneOuverte()} />
    </>
  );
}
