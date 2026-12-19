# Deploying the Khoj web app to Vercel

The `web/` Next.js app is the single developer portal (+ consumer site). The Python
extraction pipeline is NOT deployed here — it's a batch job that runs locally. Only this
folder goes to Vercel.

## Vercel project settings
- **Root Directory:** `web`  ← important; the repo root is the data pipeline.
- **Framework preset:** Next.js (auto-detected).
- **Build command / Install / Output:** defaults (`next build`). No overrides.
- Node 20+ (Vercel default is fine; built locally on Node 24).

## Environment variables (Production + Preview)
| Var | Required | Value / note |
|---|---|---|
| `SUPABASE_URL` | ✅ | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | service-role key — server-only; powers signup + key create/list + usage reads |
| `SUPABASE_ANON_KEY` | ✅ | anon key — used for password login. **Must NOT be a `NEXT_PUBLIC_` name**: this is read server-side only, and a `NEXT_PUBLIC_` var marked "Sensitive" in Vercel is withheld from the build-time inline → resolves to `undefined` → every login fails. Legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` is still read as a fallback. |
| `ADMIN_SESSION_SECRET` | ✅ | strong random string; signs the `dev_session` cookie (HMAC). Must be set and stable, or login/signup throw. |
| `NEXT_PUBLIC_API_BASE` | ⬜ recommended | `https://khoj-ibli.onrender.com` (the live API). Has a default, but set it explicitly. |

**Do NOT set `ADMIN_ENABLED`.** The middleware 404s all `/admin` routes unless it's
`"true"`, so leaving it unset keeps the admin console completely off in production.
`ADMIN_PASSWORD` is therefore not needed either (nothing to protect). `NEXT_PUBLIC_SUPABASE_URL`
is unused by the code — skip it.

### Billing (Razorpay) — optional until you add keys
The paywall is **inert until these are set** — the dashboard shows "Billing coming soon"
and nothing breaks. Add them (test keys first, then live) to turn it on:

| Var | Note |
|---|---|
| `RAZORPAY_KEY_ID` | Key id (test `rzp_test_…` → live `rzp_live_…`) |
| `RAZORPAY_KEY_SECRET` | Key secret — server-only |
| `RAZORPAY_WEBHOOK_SECRET` | The secret you set on the webhook in the Razorpay dashboard |
| `RAZORPAY_PLAN_ID_PRO` | The Razorpay **Plan** id for Pro (`plan_…`), created in the dashboard |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Same key id, exposed to Checkout.js in the browser |
| ~~`NEXT_PUBLIC_RAZORPAY_PRO_PRICE`~~ | **Removed** — the Pro display price now lives in code (`lib/plans.ts` → `PRO_PRICE_LABEL`), so it can't drift between local and prod. Keep that label in sync with the Razorpay Plan amount. |
| `RAZORPAY_ONETIME_AMOUNT_PAISE` | (optional) price of a one-time Pro month, in paise. Default `29900` (₹299) |

**Razorpay dashboard setup:** create a recurring **Plan** (→ `RAZORPAY_PLAN_ID_PRO`), then a
**Webhook** pointed at `https://<app>/api/razorpay/webhook` with secret = `RAZORPAY_WEBHOOK_SECRET`
and these events enabled: the `subscription.*` events (recurring) **and `payment.captured`**
(the one-time Order path). Flipping test→live is just swapping these keys.

> One-time Pro uses the Orders API (no Plan needed) and grants Pro for `ONE_TIME_DAYS` (30);
> the Go API enforces the lapse via `api_keys.plan_expires_at` (see migration
> `20261206130000_one_time_payments.sql` — apply it before deploying the Go API).

### Auth emails (password reset) — Supabase SMTP
Forgot/reset password uses a **6-digit code** (OTP), not a magic link. The code flow
(`requestPasswordReset` → `resetPassword` in `app/developers/actions.ts`) is server-side and
needs **no Vercel env var and no redeploy** — the email is sent by Supabase. Two one-time
steps in the **Supabase dashboard**:

1. **Custom SMTP** (Authentication → Emails → SMTP Settings → enable). The default Supabase
   mailer can't edit templates, so custom SMTP is required. Any provider works; the no-domain
   path is **Gmail SMTP**:
   | Field | Value |
   |---|---|
   | Host | `smtp.gmail.com` |
   | Port | `465` |
   | Username | a Gmail address (dedicated, e.g. `khoj.api.noreply@gmail.com`) |
   | Password | a Gmail **App Password** (16 chars; needs 2-Step Verification on, from https://myaccount.google.com/apppasswords) |
   | Sender email | the same Gmail address |
   | Sender name | `Khoj` |

   Gmail free SMTP sends ~500/day — fine for a demo. (Resend is the alternative but needs a
   verified domain; `onboarding@resend.dev` only mails your own Resend-account address.)

2. **Reset Password template** (Authentication → Emails → Templates → *Reset Password*): the
   code needs the **token**, not the default link, so the body must include `{{ .Token }}`:
   ```html
   <p>Your Khoj password reset code is: <strong>{{ .Token }}</strong></p>
   <p>This code expires in 1 hour. If you didn't request it, ignore this email.</p>
   ```

3. **Signup verification — edit TWO templates.** `signup` creates the account *unconfirmed*
   and `signInWithOtp` emails a code that `verifySignup` checks before any session or API key is
   issued (audit P0.5). Because the account starts unconfirmed, Supabase sends the **Confirm sign
   up** template (not Magic Link) — so BOTH must surface `{{ .Token }}`, or the user gets a dead
   `{{ .ConfirmationURL }}` link that redirects to the Site URL instead of a code:
   - **Confirm sign up** (Authentication → Emails → Templates → *Confirm sign up*) — the one a NEW
     account actually receives:
     ```html
     <h2>Your Khoj verification code</h2>
     <p>Enter this code to finish creating your account:</p>
     <p style="font-size:24px;font-weight:bold;letter-spacing:3px">{{ .Token }}</p>
     <p>This code expires shortly and can only be used once. If you didn't request it, ignore this email.</p>
     ```
   - **Magic Link or OTP** (same screen) — received when an ALREADY-confirmed account requests a
     passwordless code; must also use `{{ .Token }}`.

   `verifySignup` verifies with `type:"signup"` first (new account) and falls back to `type:"email"`
   (existing account), so either email works.

4. **URL Configuration** (Authentication → URL Configuration): set **Site URL** to the deployed
   web app (e.g. `https://khoj-beta-five.vercel.app`) and add both it and `http://localhost:3000`
   to **Redirect URLs** (`https://khoj-beta-five.vercel.app/**`, `http://localhost:3000/**`). The
   code-OTP flow doesn't use a redirect, but any stray confirmation link lands here.

**Smoke test (reset):** `/developers/reset` → enter email → "Send reset code" → the code
arrives by email → enter code + new password → lands in dashboard.

**Smoke test (signup):** `/developers/signup` → email + password → **no session yet** →
redirected to `/developers/verify` → the emailed code → enter it → lands in dashboard. Without a
valid code, no account session or API key is ever issued.

## What ships
All of `web/` deploys as one app. Public routes:
- `/` + `/poi/[slug]` — consumer site (dogfoods the live API)
- `/developers`, `/developers/docs`, `/developers/signup|login|dashboard` — the portal
- `/admin/*` — **404 in production** (admin disabled)

### Optional: make it developer-portal-only
If you want only the portal public for now, redirect the home page to `/developers`
(instead of the consumer site) — a one-liner we can add to `middleware.ts` or
`next.config.ts` at deploy time. Default (as built) keeps the consumer site live.

## CORS
No change needed — the Go API sends `Access-Control-Allow-Origin: *`, so the deployed
portal (new origin) can fetch the OpenAPI spec and call `/v1` (incl. the docs "try it").

## Post-deploy smoke test
1. `/` loads the India-wide consumer site (hero + stats + "Most corroborated" + destinations).
2. `/city/jaipur`, `/explore?type=festival`, `/search?q=kathak` return results; `/poi/<slug>`
   shows the Leaflet map + multi-platform "receipts" (blog/wiki/video/podcast).
3. `/developers` loads; `/developers/docs` renders the Scalar reference.
4. `/developers/signup` → create account → dashboard loads.
5. Create a key → `curl -H "X-API-Key: khoj_..." $NEXT_PUBLIC_API_BASE/v1/places?limit=3` → 200.
6. `/admin` → 404 (confirms admin is off).

Note: the Network tab on any consumer page shows the calls going to `$NEXT_PUBLIC_API_BASE/v1/*` —
the site literally runs on the public API.

## Verified before first deploy
- `next build` passes clean on the modified Next (16.2.10). `/developers/docs` prerenders static.
- Only 7 env vars referenced in code; list above is complete.
