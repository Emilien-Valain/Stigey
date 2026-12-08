import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: 0,
  reporter: "list",
  use: {
    // Port dédié : un `next dev` sur 3000 ne doit pas être réutilisé par les
    // e2e (code de dev, indicateur Next, pas de clés Stripe).
    baseURL: "http://localhost:3100",
    trace: "on-first-retry",
    // Sandbox Chromium : désactivé par défaut dans Playwright.
    launchOptions: { chromiumSandbox: true },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run build && npx next start -p 3100",
    url: "http://localhost:3100",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Achat en ligne ouvert (venteEnLigneOuverte) avec des clés factices : la
    // session Checkout échoue (attendu par e2e/carte-cadeau.spec.ts) et le
    // webhook est signé localement. De vraies clés de test passent devant.
    env: {
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? "sk_test_factice",
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET ?? "whsec_e2e_local_uniquement",
    },
  },
});
