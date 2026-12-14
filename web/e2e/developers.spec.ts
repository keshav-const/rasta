import { test, expect } from "@playwright/test";

/**
 * Developer-surface smokes: the portal landing and the interactive API docs must load,
 * since they are the top of the funnel for anyone who'd actually use the API.
 */

test("developers landing page loads", async ({ page }) => {
  await page.goto("/developers");
  // The page describes the API; assert on stable product language.
  await expect(page.getByText(/source-attributed|cultural graph|API/i).first()).toBeVisible();
});

test("the live API answers /v1/places (backing the whole site)", async ({ request }) => {
  const apiBase = process.env.E2E_API_BASE ?? "https://khoj-ibli.onrender.com";
  const res = await request.get(`${apiBase}/v1/places?city=jaipur&limit=3`);
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  // The API's single envelope shape: { data, meta } on success.
  expect(body).toHaveProperty("data");
  expect(Array.isArray(body.data)).toBeTruthy();
  // Rate-limit headers are always present (plan contract).
  expect(res.headers()["ratelimit-limit"]).toBeTruthy();
});
