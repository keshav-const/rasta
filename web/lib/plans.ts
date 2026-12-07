// Plan catalog for the portal UI. The ENFORCED limits live in the Go API
// (internal/auth.Plans) — this is the display/metadata mirror. A key's `plan` column
// is what the API reads; billing just updates that column (see lib/billing.ts).

export type PlanId = "free" | "pro" | "enterprise";

// How long a one-time (non-recurring) Pro purchase lasts. Lives here (not in the
// server-only lib/billing.ts) so both the server billing code and the client dashboard
// UI can import it. The Go API enforces the actual lapse via api_keys.plan_expires_at.
export const ONE_TIME_DAYS = 30;

// Display price for Pro, shown on the pricing cards. This is ONLY a label — the amount a
// user is actually charged is set on the Razorpay Plan (RAZORPAY_PLAN_ID_PRO) for the
// monthly subscription and on RAZORPAY_ONETIME_AMOUNT_PAISE for the one-time pass. Keep
// this string in sync with your Razorpay Plan amount. Lives in code (not an env var) so the
// price can't silently drift between local and production.
export const PRO_PRICE_LABEL = "₹299 / mo";

// Public contact address for Enterprise / sales enquiries. Shown on the pricing cards and
// the dashboard billing panel. In code (one source) so the two never disagree.
export const CONTACT_EMAIL = "keshavladdha005@gmail.com";

export type PlanInfo = {
  id: PlanId;
  name: string;
  priceLabel: string;
  reqPerMin: number;
  reqPerDay: number;
  maxPage: number;
  fullEvidence: boolean;
  selfServe: boolean; // can a developer buy it from the dashboard?
  blurb: string;
};

export const PLANS: Record<PlanId, PlanInfo> = {
  free: {
    id: "free",
    name: "Free",
    priceLabel: "₹0",
    reqPerMin: 60,
    reqPerDay: 5_000,
    maxPage: 100,
    fullEvidence: false,
    selfServe: true,
    blurb: "For prototyping and small projects.",
  },
  pro: {
    id: "pro",
    name: "Pro",
    // Display only — see PRO_PRICE_LABEL above. The real charge is on the Razorpay Plan.
    priceLabel: PRO_PRICE_LABEL,
    reqPerMin: 600,
    reqPerDay: 100_000,
    maxPage: 100,
    fullEvidence: true,
    selfServe: true,
    blurb: "Higher limits + full source evidence on every result.",
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    priceLabel: "Contact us",
    reqPerMin: 3_000,
    reqPerDay: 2_000_000,
    maxPage: 100,
    fullEvidence: true,
    selfServe: false, // sales-assisted, not self-checkout
    blurb: "Custom limits, SLAs and support.",
  },
};
