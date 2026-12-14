# Testing the Khoj web app

Unit tests cover the **pure business logic** in `lib/` with [Vitest](https://vitest.dev).
Routes/components are integration-tested via the production build (`next build`) and the
live-API smoke steps in `DEPLOY.md`; the Go API has its own tests (`rasta-api/**/*_test.go`).

## Run
```bash
npm test          # one-shot (vitest run)
npm run test:watch
```

## What's covered
| File | Logic under test |
|---|---|
| `lib/usage.test.ts` | dashboard usage math — `lastNDays` (UTC day windows), `aggregateUsage` (today/last7/last30 + 14-bar sparkline), `summarize` |
| `lib/display.test.ts` | UI formatting shared across pages — `pretty`, `typeLabel`, `platformMeta` |
| `lib/normalize.test.ts` | admin POI name `normalize` + `slugify` (suffix stripping, spelling canonicalization) |
| `lib/plans.test.ts` | plan-catalog invariants (limits increase free→pro→enterprise, evidence gating, self-serve flags) |
| `lib/khoj.test.ts` | `searchPlacesResult` tells an API outage apart from an empty result set (audit 3.1/4.1), via mocked `fetch` |

## Config notes
- `vitest.config.ts` aliases `server-only` → `test/stubs/empty.ts` so server-only modules
  (e.g. `lib/usage.ts`) import under the test runner, and `@` → project root.
- Tests live beside the code as `lib/**/*.test.ts`; `next build` ignores them (nothing imports them).

## End-to-end smokes (Playwright, audit 8.x)

Thin browser smokes over the real user flows, in `e2e/` (config: `playwright.config.ts`). They
run against a **deployed URL**, so they need no local env/secrets.

```bash
npx playwright install chromium   # first run only (downloads the browser)
npm run e2e                       # against E2E_BASE_URL (default: prod Vercel site)
npm run e2e:ui                    # interactive runner
E2E_BASE_URL=http://localhost:4321 npm run e2e   # against a local `npm run build && npm start`
```

| Spec | Flow |
|---|---|
| `e2e/smoke.spec.ts` | home hero + search box render; search routes to `/search` and shows a result/empty/error state; a direct `/search?q=` URL renders |
| `e2e/developers.spec.ts` | developer portal loads; the live `/v1/places` API returns the `{data}` envelope with `RateLimit-*` headers |

## Load test (k6, audit 8.x)

`load/khoj-load.js` bursts the API to prove the rate-limiter (`429` + `RateLimit-*`) and cache
(`X-Cache: HIT`, `304`) hold. See `load/README.md`. Diagnostic, not a CI gate.
