import Link from "next/link";
import { signup } from "../actions";
import PasswordField from "../_components/PasswordField";
import SubmitButton from "../_components/SubmitButton";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  invalid: "Enter a valid email and a password of at least 8 characters.",
  exists: "An account with that email already exists. Try signing in.",
  failed: "Could not create the account. Please try again.",
  throttled: "Too many signups from here. Please wait a little and try again.",
};

export default async function DevSignupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <div className="grid min-h-screen place-items-center bg-paper px-6">
      <div className="grain pointer-events-none absolute inset-0" />
      <form
        action={signup}
        className="relative z-10 w-full max-w-sm rounded-2xl border border-line bg-paper-card p-8 shadow-sm"
      >
        <Link href="/developers" className="mb-6 flex items-center gap-3">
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

        <h1 className="mb-1 font-display text-xl font-semibold text-ink">Create account</h1>
        <p className="mb-6 text-sm text-ink-soft">
          Get an API key for the Khoj cultural graph. We’ll email you a one-time code to verify
          your address.
        </p>

        <label htmlFor="email" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-ink-mute">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoFocus
          autoComplete="email"
          className="mb-4 w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-ink"
        />

        <label htmlFor="password" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-ink-mute">
          Password
        </label>
        <div className="mb-4">
          <PasswordField name="password" autoComplete="new-password" minLength={8} showStrength />
        </div>

        {error ? (
          <p className="mb-4 text-sm text-vermilion">{ERRORS[error] ?? ERRORS.failed}</p>
        ) : null}

        <SubmitButton label="Create account" pendingLabel="Creating account…" />

        <p className="mt-5 text-center text-sm text-ink-soft">
          Already have an account?{" "}
          <Link href="/developers/login" className="font-medium text-ink underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
