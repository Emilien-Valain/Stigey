import { getBattementMinutes, getOuvertureMois } from "@/lib/data/reglages";
import ReglagesClient from "./ReglagesClient";
import OuvertureCalendrier from "./OuvertureCalendrier";

export default async function ReglagesPage() {
  const [battement, ouverture] = await Promise.all([getBattementMinutes(), getOuvertureMois()]);
  return (
    <>
      <ReglagesClient battementInitial={battement} />
      <OuvertureCalendrier ouvertureInitiale={ouverture} />
    </>
  );
}
