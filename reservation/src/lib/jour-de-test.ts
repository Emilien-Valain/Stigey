// Date de soin pour les tests d'intégration : creer_reservation (site) refuse
// un jour au-delà de l'Ouverture du calendrier (3 mois par défaut, soit au
// moins ~90 jours). Le seed ne remplit que jusqu'à J+10 : un décalage entre
// 30 et 80 jours tombe dans le calendrier ouvert, sur un jour vide.
// Prendre un décalage différent par fichier pour éviter les collisions.
export function jourDeTest(decalageJours: number): string {
  const d = new Date();
  d.setDate(d.getDate() + decalageJours);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const j = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${j}`;
}
