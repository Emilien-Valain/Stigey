"use client";

// Choix d'un jour puis d'un Créneau libre, côté praticienne : Réservation
// depuis une Carte cadeau et Nouvelle réservation. Les heures viennent du
// serveur (heuresLibres, ADR-0006) ; `heures === null` tant qu'aucun jour
// n'est chargé.

const ETIQUETTE =
  "mb-1.5 block font-sans text-[9.5px] font-bold tracking-[0.2em] text-taupe uppercase";
const CHAMP =
  "w-full rounded-[10px] border border-coffee/[.18] bg-white px-3.5 py-3.5 text-sm text-coffee";

export default function ChoixCreneau({
  jour,
  onJour,
  min,
  max,
  heures,
  chargement,
  heure,
  onHeure,
  disabled,
}: {
  jour: string;
  onJour: (jour: string) => void;
  min: string;
  max?: string;
  heures: string[] | null;
  chargement: boolean;
  heure: string;
  onHeure: (heure: string) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <label className="block">
        <span className={ETIQUETTE}>Jour</span>
        <input
          type="date"
          required
          disabled={disabled}
          min={min}
          max={max}
          value={jour}
          onChange={(e) => onJour(e.target.value)}
          className={CHAMP}
        />
      </label>

      {jour && (
        <div>
          <div className={ETIQUETTE}>Créneau</div>
          {chargement || heures === null ? (
            <div className="text-[12.5px] text-taupe">{chargement ? "Recherche des créneaux…" : ""}</div>
          ) : heures.length === 0 ? (
            <div className="text-[12.5px] text-taupe">Aucun créneau libre ce jour-là.</div>
          ) : (
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Créneaux libres">
              {heures.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={heure === h}
                  onClick={() => onHeure(h)}
                  className={`min-h-[44px] rounded-[10px] border font-serif text-[16px] ${
                    heure === h ? "border-brownred bg-cottonrose" : "border-coffee/[.14] bg-white"
                  }`}
                >
                  {h}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
