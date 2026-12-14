import { test, expect } from "@playwright/test";

/**
 * Consumer-site smokes: the landing page and the search flow — the two things that must
 * never be broken for a visitor. Assertions target stable copy / aria labels, not styling.
 */

test("home page loads with hero + search box", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Khoj/i);
  // Hero headline (stable product copy).
  await expect(
    page.getByRole("heading", { name: /every claim with receipts/i })
  ).toBeVisible();
  // The search island is present and labelled.
  await expect(page.getByLabel("Search the cultural graph")).toBeVisible();
});

test("search from the home page routes to /search and renders a result state", async ({ page }) => {
  await page.goto("/");
  const box = page.getByLabel("Search the cultural graph");
  await box.fill("jaipur");
  await box.press("Enter");

  await expect(page).toHaveURL(/\/search\?q=jaipur/);
  await expect(page.getByRole("heading", { name: /search the graph/i })).toBeVisible();

  // Either we got results ("N results for …") or the explicit empty/error states —
  // all three are valid rendered outcomes; a blank page is not.
  const outcome = page.getByText(
    /results? for|no results|couldn.t reach|try again in a moment/i
  );
  await expect(outcome.first()).toBeVisible();
});

test("a direct /search URL renders the query", async ({ page }) => {
  await page.goto("/search?q=kochi");
  await expect(page.getByRole("heading", { name: /search the graph/i })).toBeVisible();
  await expect(page.getByText(/kochi/i).first()).toBeVisible();
});
