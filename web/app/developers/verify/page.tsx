import Link from "next/link";
import { verifySignup, resendSignupCode } from "../actions";
import SubmitButton from "../_components/SubmitButton";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  invalid: "Enter the code from the email.",
  code: "That code is incorrect or has expired. Request a new one below.",
};

function Brand() {
  return (
    <Link href="/developers" className="mb-6 flex items-center gap-3">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-vermilion font-display text-lg font-semibold text-paper">
        K
      </span>
      <span className="leading-tight">
        <span className="block font-display text-base font-semibold text-ink">Khoj</span>
        <span className="block text-[11px] uppercase tracking-[0.2em] text-ink-mute">Developers</span>
      </span>
    </Link>
  );
}

export default async function VerifySignupPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; error?: string; sent?: string }>;
}) {
  const { email = "", error, sent } = await searchParams;

  return (
    <div className="grid min-h-screen place-items-center bg-paper px-6">
      <div className="grain pointer-events-none absolute inset-0" />
      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-line bg-paper-card p-8 shadow-sm">
        <Brand />

        <h1 className="mb-1 font-display text-xl font-semibold text-ink">Verify your email</h1>
        <p className="mb-6 text-sm text-ink-soft">
          We sent a one-time code to{" "}
          <span className="font-medium text-ink">{email || "your email"}</span>. Enter it to finish
          creating your account.
        </p>

        {sent === "1" ? (
          <p className="mb-4 text-sm text-ink-soft">A new code is on its way.</p>
        ) : null}

        <form action={verifySignup}>
          <input type="hidden" name="email" value={email} />
          <label htmlFor="code" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-ink-mute">
            Verification code
          </label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            pattern="\d{6,10}"
            maxLength={10}
            required
            autoFocus
            placeholder="Code from the email"
            className="mb-4 w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm tracking-[0.15em] text-ink outline-none transition focus:border-ink"
          />

          {error ? <p className="mb-4 text-sm text-vermilion">{ERRORS[error] ?? ERRORS.code}</p> : null}

          <SubmitButton label="Verify & continue" pendingLabel="Verifying…" />
        </form>

        <form action={resendSignupCode} className="mt-4">
          <input type="hidden" name="email" value={email} />
          <button type="submit" className="w-full text-center text-sm text-ink-soft underline underline-offset-4">
            Didn’t get it? Resend code
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-ink-soft">
          <Link href="/developers/login" className="font-medium text-ink underline underline-offset-4">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
