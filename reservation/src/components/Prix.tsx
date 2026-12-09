import { pastillePromotion, type PrixAffiche } from "@/lib/catalogue";
import type { PromotionEnCours } from "@/lib/promotion/types";

// Prix du jour, avec le prix initial barré pendant une Promotion (ADR-0013).
// Hérite de la typo de la ligne qui l'accueille. Le prix barré est masqué aux
// lecteurs d'écran, qui entendent « 32 € au lieu de 40 € ».
export function Prix({ prix }: { prix: PrixAffiche | null }) {
  if (!prix) return null;
  return (
    <span>
      {prix.prefixe && <>{prix.prefixe} </>}
      {prix.prixInitial && (
        <>
          <s aria-hidden className="font-normal opacity-60">
            {prix.prixInitial}
          </s>{" "}
        </>
      )}
      {prix.prix}
      {prix.prixInitial && <span className="sr-only"> au lieu de {prix.prixInitial}</span>}
    </span>
  );
}

// Pastille « -20 % jusqu'au 31 janvier » (préfixée du nom s'il est public).
// Indépendante du « Coup de cœur » : une Prestation peut porter les deux.
export function PastillePromotion({
  promotion,
  className = "",
}: {
  promotion: PromotionEnCours | null;
  className?: string;
}) {
  if (!promotion) return null;
  return (
    <span
      className={`inline-block rounded-full bg-sunflower px-2.5 py-1 font-sans text-[9px] leading-[1.4] font-bold tracking-[0.14em] text-coffee uppercase ${className}`}
    >
      {pastillePromotion(promotion)}
    </span>
  );
}
