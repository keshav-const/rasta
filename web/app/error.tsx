"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

// Route-level error boundary (audit P2.4). Catches unexpected runtime errors in a segment
// and shows a branded, recoverable fallback instead of a blank/unstyled crash. NOTE: this
// fork passes `unstable_retry` (not the vanilla `reset`) to re-render the segment.
export default function Error({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    // Surface the error for monitoring; the digest ties it to the server log line.
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-paper px-6 text-center">
      <p className="font-mono text-sm uppercase tracking-widest text-ink-mute">Something broke</p>
      <h1 className="mt-3 font-display text-3xl font-semibold text-ink sm:text-4xl">
        This page hit an unexpected error.
      </h1>
      <p className="mt-3 max-w-md text-ink-soft">
        It&rsquo;s on our side, not yours. You can retry, or head back home.
      </p>
      {error.digest && (
        <p className="mt-2 font-mono text-xs text-ink-mute">Reference: {error.digest}</p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => unstable_retry()}
          className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-paper transition hover:bg-ink/90"
        >
          Try again
        </button>
        <a
          href="/"
          className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink transition hover:border-ink/30"
        >
          Back to home
        </a>
      </div>
    </div>
  );
}
