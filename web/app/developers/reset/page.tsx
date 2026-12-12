import Link from "next/link";
import { requestPasswordReset, resetPassword } from "../actions";
import PasswordField from "../_components/PasswordField";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  invalid: "Enter the code from the email and a new password of at least 8 characters.",
  code: "That code is incorrect or has expired. Request a new one below.",
  failed: "Couldn’t update the password. Please try again.",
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

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; email?: string; error?: string }>;
}) {
  const { sent, email = "", error } = await searchParams;
  const codeSent = sent === "1";

  return (
    <div className="grid min-h-screen place-items-center bg-paper px-6">
      <div className="grain pointer-events-none absolute inset-0" />
      <div className="relative z-10 w-full max-w-sm rounded-2xl border border-line bg-paper-card p-8 shadow-sm">
        <Brand />

        {!codeSent ? (
          /* Step 1 — request a code */
          <form action={requestPasswordReset}>
            <h1 className="mb-1 font-display text-xl font-semibold text-ink">Reset password</h1>
            <p className="mb-6 text-sm text-ink-soft">
              Enter your account email and we’ll send a one-time code to reset your password.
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
              defaultValue={email}
              autoComplete="email"
              className="mb-4 w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-ink"
            />

            <button
              type="submit"
              className="w-full rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-paper transition hover:opacity-90"
            >
              Send reset code
            </button>

            <p className="mt-5 text-center text-sm text-ink-soft">
              Remembered it?{" "}
              <Link href="/developers/login" className="font-medium text-ink underline underline-offset-4">
                Sign in
              </Link>
            </p>
          </form>
        ) : (
          /* Step 2 — enter the code + new password */
          <form action={resetPassword}>
            <h1 className="mb-1 font-display text-xl font-semibold text-ink">Enter your code</h1>
            <p className="mb-6 text-sm text-ink-soft">
              If an account exists for <span className="font-medium text-ink">{email}</span>, we’ve
              emailed a one-time code. Enter it with your new password.
            </p>

            <input type="hidden" name="email" value={email} />

            <label htmlFor="code" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-ink-mute">
              Reset code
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

            <label htmlFor="password" className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-ink-mute">
              New password
            </label>
            <div className="mb-4">
              <PasswordField name="password" autoComplete="new-password" minLength={8} showStrength />
            </div>

            {error ? (
              <p className="mb-4 text-sm text-vermilion">{ERRORS[error] ?? ERRORS.failed}</p>
            ) : null}

            <button
              type="submit"
              className="w-full rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-paper transition hover:opacity-90"
            >
              Reset password
            </button>

            <p className="mt-5 text-center text-sm text-ink-soft">
              Didn’t get it?{" "}
              <Link
                href={`/developers/reset?email=${encodeURIComponent(email)}`}
                className="font-medium text-ink underline underline-offset-4"
              >
                Send a new code
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
