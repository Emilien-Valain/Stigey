import { afterEach, describe, expect, it, vi } from "vitest";
import { urlBoutique } from "./boutique";

afterEach(() => vi.unstubAllEnvs());

describe("urlBoutique", () => {
  it("est cachée tant que BOUTIQUE_URL n'est pas définie", () => {
    vi.stubEnv("BOUTIQUE_URL", "");
    expect(urlBoutique()).toBeNull();
  });

  it("renvoie l'adresse de la boutique une fois définie", () => {
    vi.stubEnv("BOUTIQUE_URL", "https://shop.stigey.com");
    expect(urlBoutique()).toBe("https://shop.stigey.com");
  });

  it("ignore une valeur qui n'est pas une adresse web", () => {
    vi.stubEnv("BOUTIQUE_URL", "javascript:alert(1)");
    expect(urlBoutique()).toBeNull();
    vi.stubEnv("BOUTIQUE_URL", "shop.stigey.com");
    expect(urlBoutique()).toBeNull();
  });
});
