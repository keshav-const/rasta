import Link from "next/link";
import { PLANS, ONE_TIME_DAYS, CONTACT_EMAIL, type PlanId, type PlanInfo } from "@/lib/plans";

// Public, server-rendered pricing cards. Shared by the /developers/pricing page and the
// landing-page teaser so the two never drift from lib/plans.ts (the display mirror of the
// Go API's enforced limits). No "use client" / no checkout here: the buttons only NAVIGATE.
// The real Razorpay checkout lives in the dashboard (BillingPanel), which is session-bound.
//
//  - signed OUT -> every actionable button routes to /developers/signup (you need an
//    account before you can hold a key or pay).
//  - signed IN  -> the user's current plan shows a "Current plan" badge; the others link to
//    the dashboard, where the actual Subscribe / Pay-once flow runs.
//  - Enterprise -> always "Contact sales" (not self-serve).

const ENTERPRISE_MAILTO = `mailto:${CONTACT_EMAIL}?subject=Khoj%20API%20Enterprise`;
const ORDER: PlanId[] = ["free", "pro", "enterprise"];

type Variant = "full" | "teaser";

// Marketing one-liner per tier — the "why this plan" line under the price. Kept here (not in
// lib/plans.ts, which mirrors the API's enforced limits) because it's pure copy.
const TAGLINE: Record<PlanId, string> = {
  free: "Everything you need to build and ship a prototype.",
  pro: "Production limits and the full evidence trail on every call.",
  enterprise: "For high-volume and mission-critical workloads.",
};

const nf = new Intl.NumberFormat("en-IN");

/** The curated bullet list for a card. Numbers come straight from PLANS so they can't lie
 *  about the enforced limits; the rest is positioning copy. */
function features(plan: PlanInfo, variant: Variant): string[] {
  const common = [
    `${nf.format(plan.reqPerMin)} requests / minute`,
    `${nf.format(plan.reqPerDay)} requests / day`,
    plan.fullEvidence ? "Full source evidence on every result" : "Core response fields",
  ];
  const extra: Record<PlanId, string[]> = {
    free: ["Keyless trial — no card required", "Corroboration & recency signals"],
    pro: [
      "Corroboration, recency, geo & fuzzy search",
      variant === "full" ? `Monthly, or a one-time ${ONE_TIME_DAYS}-day pass` : "Cancel anytime",
    ],
    enterprise: ["Custom SLAs & priority support", "Volume pricing"],
  };
  return [...common, ...extra[plan.id]];
}

function Check() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className="mt-[3px] h-3.5 w-3.5 shrink-0 text-vermilion"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
    >
      <path d="M4 10.5l4 4 8-9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Cta({
  plan,
  signedIn,
  currentPlan,
}: {
  plan: PlanInfo;
  signedIn: boolean;
  currentPlan: PlanId | null;
}) {
  const isCurrent = signedIn && currentPlan === plan.id;
  const solid = plan.id === "pro";

  const base =
    "block w-full rounded-xl px-4 py-2.5 text-center text-sm font-medium transition";
  const solidCls = `${base} bg-ink text-paper hover:opacity-90`;
  const outlineCls = `${base} border border-line text-ink hover:border-ink`;

  if (isCurrent) {
    return (
      <div className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-vermilion bg-vermilion/5 px-4 py-2.5 text-sm font-medium text-vermilion">
        <Check />
        <span>Current plan</span>
      </div>
    );
  }

  if (plan.id === "enterprise") {
    // Opens the visitor's mail client with CONTACT_EMAIL as the recipient and a prefilled
    // subject.
    return (
      <a href={ENTERPRISE_MAILTO} className={outlineCls}>
        Contact sales
      </a>
    );
  }

  if (signedIn) {
    return (
      <Link href="/developers/dashboard" className={solid ? solidCls : outlineCls}>
        Manage in dashboard
      </Link>
    );
  }

  return (
    <Link href="/developers/signup" className={solid ? solidCls : outlineCls}>
      {plan.id === "free" ? "Start free" : "Upgrade to Pro"}
    </Link>
  );
}

function Card({
  plan,
  signedIn,
  currentPlan,
  variant,
}: {
  plan: PlanInfo;
  signedIn: boolean;
  currentPlan: PlanId | null;
  variant: Variant;
}) {
  const highlight = plan.id === "pro";
  const isCurrent = signedIn && currentPlan === plan.id;

  return (
    <div
      className={`relative flex flex-col rounded-2xl p-6 transition ${
        highlight
          ? "border-2 border-ink bg-paper-card shadow-[0_8px_30px_-12px_rgba(0,0,0,0.25)] lg:-mt-3 lg:pb-8"
          : "border border-line bg-paper-card"
      } ${isCurrent ? "ring-2 ring-vermilion ring-offset-2 ring-offset-paper" : ""}`}
    >
      {highlight && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-vermilion px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-paper">
          Most popular
        </span>
      )}

      {/* Name */}
      <h3 className="font-display text-lg font-semibold text-ink">{plan.name}</h3>

      {/* Price */}
      <div className="mt-2 flex items-baseline gap-1">
        <span className="font-display text-3xl font-semibold tracking-tight text-ink">
          {plan.priceLabel.split(" / ")[0]}
        </span>
        {plan.priceLabel.includes(" / ") && (
          <span className="text-sm text-ink-mute">/ {plan.priceLabel.split(" / ")[1]}</span>
        )}
      </div>

      {/* Tagline */}
      <p className="mt-2 min-h-[2.5rem] text-sm leading-snug text-ink-soft">{TAGLINE[plan.id]}</p>

      {/* CTA (above the fold on the card, like most pricing pages) */}
      <div className="mt-5">
        <Cta plan={plan} signedIn={signedIn} currentPlan={currentPlan} />
      </div>

      {/* Features */}
      <ul className="mt-6 space-y-2.5 border-t border-line pt-5 text-sm text-ink-soft">
        {features(plan, variant).map((f) => (
          <li key={f} className="flex items-start gap-2">
            <Check />
            <span>{f}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function PricingPlans({
  signedIn,
  currentPlan = null,
  variant = "full",
}: {
  signedIn: boolean;
  currentPlan?: PlanId | null;
  variant?: Variant;
}) {
  return (
    <div className="grid items-start gap-5 sm:grid-cols-3">
      {ORDER.map((id) => (
        <Card
          key={id}
          plan={PLANS[id]}
          signedIn={signedIn}
          currentPlan={currentPlan}
          variant={variant}
        />
      ))}
    </div>
  );
}
