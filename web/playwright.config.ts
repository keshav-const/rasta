import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright e2e smokes (audit 8.x).
 *
 * These are *smokes* — a thin layer that proves the real user flows render and work
 * end-to-end (home → search → results, developer portal, API docs), complementing the
 * Vitest unit layer (`lib/**`) which covers pure logic. They run against a deployed URL,
 * so they need no local env/secrets:
 *
 *   npx playwright test                      # against E2E_BASE_URL (default: prod Vercel)
 *   E2E_BASE_URL=http://localhost:4321 \
 *     npm run build && npm start & \
 *     npx playwright test                    # against a local server
 *
 * First run needs browsers: `npx playwright install chromium`.
 */
const baseURL = process.env.E2E_BASE_URL ?? "https://khoj-beta-five.vercel.app";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    // The graph is served from Render/Vercel on hobby tiers; give cold starts room.
    navigationTimeout: 20_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
