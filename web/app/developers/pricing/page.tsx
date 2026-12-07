import Link from "next/link";
import type { Metadata } from "next";
import { readDevSession } from "@/lib/devauth";
import { getUserPlan } from "@/lib/billing";
import { ONE_TIME_DAYS, type PlanId } from "@/lib/plans";
import PricingPlans from "../_components/PricingPlans";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pricing · Khoj API",
  description:
    "Simple, usage-based pricing for the Khoj cultural-data API. Keyless to try, a free key for higher limits, and Pro for full source evidence.",
};

const FAQ = [
  {
    q: "Do I need an account to try it?",
    a: "No. The API is keyless to try, at a tight rate limit. Create a free key when you want higher limits and full source evidence on every result.",
  },
  {
    q: "How does billing work?",
    a: "Pro is a monthly subscription you can cancel anytime. There is also a one-time option — a single payment that unlocks Pro for " +
      ONE_TIME_DAYS +
      " days with no auto-renewal. Both are set up from your dashboard.",
  },
  {
    q: "What happens when my plan changes?",
    a: "Your plan is attached to your API keys and enforced by the API on every request — so an upgrade takes effect within seconds, and a lapse cleanly reverts you to Free limits.",
  },
  {
    q: "What is Enterprise?",
    a: "Custom limits, SLAs and support for higher-volume or production-critical use. It is sales-assisted rather than self-checkout — get in touch and we'll size it with you.",
  },
];

export default async function PricingPage() {
  const session = await readDevSession();
  const currentPlan: PlanId | null = session ? await getUserPlan(session.sub) : null;

  return (
    <div className="min-h-screen bg-paper">
      <div className="grain pointer-events-none absolute inset-0" />
      <div className="relative z-10">
        {/* Nav — mirrors the landing header */}
        <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
          <Link href="/developers" className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-vermilion font-display text-lg font-semibold text-paper">
              K
            </span>
            <span className="leading-tight">
              <span className="block font-display text-base font-semibold text-ink">Khoj</span>
              <span className="block text-[11px] uppercase tracking-[0.2em] text-ink-mute">
                Developers
              </span>
            </span>
          </Link>
          <nav className="flex items-center gap-2 text-sm">
            <Link href="/developers/docs" className="rounded-xl px-3 py-2 text-ink-soft transition hover:text-ink">
              Docs
            </Link>
            <Link href="/developers/pricing" className="rounded-xl px-3 py-2 font-medium text-ink">
              Pricing
            </Link>
            {session ? (
              <Link href="/developers/dashboard" className="rounded-xl bg-ink px-3.5 py-2 font-medium text-paper transition hover:opacity-90">
                Dashboard
              </Link>
            ) : (
              <>
                <Link href="/developers/login" className="rounded-xl px-3 py-2 text-ink-soft transition hover:text-ink">
                  Sign in
                </Link>
                <Link href="/developers/signup" className="rounded-xl bg-ink px-3.5 py-2 font-medium text-paper transition hover:opacity-90">
                  Get a key
                </Link>
              </>
            )}
          </nav>
        </header>

        {/* Heading */}
        <section className="mx-auto max-w-5xl px-6 pt-8 pb-10">
          <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.25em] text-vermilion">
            Pricing
          </p>
          <h1 className="max-w-3xl font-display text-4xl font-semibold leading-tight text-ink sm:text-5xl">
            Start free. Pay only when you scale.
          </h1>
          <p className="mt-4 max-w-2xl text-base text-ink-soft">
            Keyless to try, a free key for higher limits, and Pro for full source evidence on every
            result. {session ? "You're signed in — your current plan is highlighted below." : "Create an account to pick up a plan."}
          </p>

          <div className="mt-8">
            <PricingPlans variant="full" signedIn={!!session} currentPlan={currentPlan} />
          </div>

          <p className="mt-4 text-xs text-ink-mute">
            Limits shown are enforced by the API per request. Prices in INR.
          </p>
        </section>

        {/* FAQ */}
        <section className="mx-auto max-w-5xl px-6 pb-20">
          <h2 className="mb-5 font-display text-2xl font-semibold text-ink">Questions</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {FAQ.map((f) => (
              <div key={f.q} className="rounded-2xl border border-line bg-paper-card p-5">
                <h3 className="mb-2 font-display text-base font-semibold text-ink">{f.q}</h3>
                <p className="text-sm text-ink-soft">{f.a}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-wrap gap-3">
            <Link
              href={session ? "/developers/dashboard" : "/developers/signup"}
              className="rounded-xl bg-vermilion px-5 py-2.5 text-sm font-medium text-paper transition hover:opacity-90"
            >
              {session ? "Go to dashboard" : "Get an API key"}
            </Link>
            <Link href="/developers/docs" className="rounded-xl border border-line px-5 py-2.5 text-sm font-medium text-ink transition hover:border-ink">
              Read the docs
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
