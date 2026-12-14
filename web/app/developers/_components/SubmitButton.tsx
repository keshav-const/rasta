"use client";

import { useFormStatus } from "react-dom";

/**
 * Submit button wired to the parent <form>'s server-action status. While the action
 * is in flight it disables itself and shows a spinner, so a slow signup/login can't be
 * pressed twice (double-submits were tripping the login throttle). Must live INSIDE the
 * <form> whose action it reports on — that's how useFormStatus finds it.
 */
export default function SubmitButton({
  label,
  pendingLabel,
  className = "w-full rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-paper transition hover:opacity-90 disabled:opacity-60",
}: {
  label: string;
  pendingLabel?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className}>
      <span className="inline-flex items-center justify-center gap-2">
        {pending && (
          <svg
            className="h-4 w-4 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
              className="opacity-90"
              fill="currentColor"
              d="M4 12a8 8 0 0 1 8-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        )}
        {pending ? pendingLabel ?? "Please wait…" : label}
      </span>
    </button>
  );
}
