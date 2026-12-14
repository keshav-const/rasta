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

## Not yet here (good next steps)
- Playwright e2e smokes (home renders, search returns results, `/developers/signup` loads) —
  run against a `next start` server or the deployed URL.
- A `k6`/`vegeta` load script exercising the API rate-limiter + cache under burst.
