import { afterEach, describe, expect, it, vi } from "vitest";
import { venteEnLigneOuverte } from "./vente-en-ligne";

afterEach(() => vi.unstubAllEnvs());

describe("venteEnLigneOuverte", () => {
  it("est fermée sans clés Stripe", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(venteEnLigneOuverte()).toBe(false);
  });

  it("est fermée avec une seule des deux clés : le webhook doit pouvoir créer la carte", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    expect(venteEnLigneOuverte()).toBe(false);
  });

  it("est ouverte avec la clé secrète et le secret du webhook", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_x");
    expect(venteEnLigneOuverte()).toBe(true);
  });
});
