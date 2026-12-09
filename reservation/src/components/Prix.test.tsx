import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PastillePromotion, Prix } from "./Prix";

afterEach(() => {
  cleanup();
});

describe("Prix", () => {
  it("barre le prix initial et le fait lire « au lieu de » aux lecteurs d'écran", () => {
    const { container } = render(
      <Prix prix={{ prefixe: "à partir de", prix: "34 €", prixInitial: "40 €" }} />,
    );
    const barre = container.querySelector("s");
    expect(barre).toHaveTextContent("40 €");
    expect(barre).toHaveAttribute("aria-hidden");
    expect(container).toHaveTextContent("à partir de 40 € 34 € au lieu de 40 €");
  });

  it("affiche le prix seul sans promotion", () => {
    const { container } = render(<Prix prix={{ prefixe: null, prix: "45 €", prixInitial: null }} />);
    expect(container.querySelector("s")).toBeNull();
    expect(container).toHaveTextContent(/^45 €$/);
  });
});

describe("PastillePromotion", () => {
  it("n'affiche rien sans promotion", () => {
    const { container } = render(<PastillePromotion promotion={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("affiche le nom public, le pourcentage et la date de fin", () => {
    const { container } = render(
      <PastillePromotion
        promotion={{ prestationId: "p", pourcentage: 20, fin: "2027-01-31", nom: "Offre de janvier" }}
      />,
    );
    expect(container).toHaveTextContent("Offre de janvier · -20 % jusqu'au 31 janvier");
  });
});
