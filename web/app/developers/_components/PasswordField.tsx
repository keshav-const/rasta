"use client";

import { useState } from "react";

// Password input with a show/hide (eye) toggle, usable inside a server-action <form>
// (it submits normally via its `name`). Optionally renders a lightweight strength meter
// for signup/reset. Purely a UX aid — the real minimum (8 chars) is also enforced
// server-side in the actions.

function scorePassword(pw: string): { score: number; label: string; checks: { ok: boolean; text: string }[] } {
  const checks = [
    { ok: pw.length >= 8, text: "8+ characters" },
    { ok: /[a-zA-Z]/.test(pw), text: "a letter" },
    { ok: /\d/.test(pw), text: "a number" },
    { ok: /[^a-zA-Z0-9]/.test(pw), text: "a symbol" },
  ];
  let score = checks.filter((c) => c.ok).length;
  if (pw.length >= 12 && score >= 3) score = 4; // length bonus
  if (pw.length === 0) score = 0;
  const label = ["", "Weak", "Fair", "Good", "Strong"][score];
  return { score, label, checks };
}

const BAR_COLOR = ["bg-line", "bg-vermilion", "bg-vermilion", "bg-ink", "bg-ink"];

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
      {off ? (
        <>
          <path d="M3 3l18 18" strokeLinecap="round" />
          <path d="M10.6 5.1A9.8 9.8 0 0112 5c5 0 9 4.5 10 7a13 13 0 01-2.2 3.2M6.2 6.2A13 13 0 002 12c1 2.5 5 7 10 7a9.8 9.8 0 004.1-.9" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M9.9 9.9a3 3 0 004.2 4.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </svg>
  );
}

export default function PasswordField({
  name = "password",
  id = "password",
  autoComplete = "current-password",
  autoFocus = false,
  minLength,
  showStrength = false,
}: {
  name?: string;
  id?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  minLength?: number;
  showStrength?: boolean;
}) {
  const [show, setShow] = useState(false);
  const [value, setValue] = useState("");
  const { score, label, checks } = scorePassword(value);

  return (
    <div>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={show ? "text" : "password"}
          required
          minLength={minLength}
          autoFocus={autoFocus}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 pr-10 text-sm text-ink outline-none transition focus:border-ink"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide password" : "Show password"}
          title={show ? "Hide password" : "Show password"}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-mute transition hover:text-ink"
        >
          <EyeIcon off={show} />
        </button>
      </div>

      {showStrength && value.length > 0 && (
        <div className="mt-2">
          <div className="flex gap-1">
            {[1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={`h-1 flex-1 rounded-full transition ${i <= score ? BAR_COLOR[score] : "bg-line"}`}
              />
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-mute">
            <span className="font-medium text-ink-soft">{label}</span>
            {checks.map((c) => (
              <span key={c.text} className={c.ok ? "text-ink-soft" : ""}>
                {c.ok ? "✓" : "○"} {c.text}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
