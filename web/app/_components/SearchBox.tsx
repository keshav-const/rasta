"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Search input + button. Uses an explicit onSubmit → router.push so pressing Enter in the
 * field navigates exactly like clicking the button (the plain GET form wasn't submitting on
 * Enter reliably). Trims the query and ignores empty submits. Styling is passed in so the
 * same island serves the hero (light-on-photo) and the /search page (ink-on-paper).
 */
export default function SearchBox({
  defaultValue = "",
  placeholder,
  autoFocus = false,
  formClassName,
  inputClassName,
  buttonClassName,
  buttonLabel = "Search",
}: {
  defaultValue?: string;
  placeholder: string;
  autoFocus?: boolean;
  formClassName: string;
  inputClassName: string;
  buttonClassName: string;
  buttonLabel?: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(defaultValue);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const term = q.trim();
    if (term) router.push(`/search?q=${encodeURIComponent(term)}`);
  }

  return (
    <form onSubmit={onSubmit} className={formClassName} role="search">
      <input
        name="q"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label="Search the cultural graph"
        className={inputClassName}
      />
      <button type="submit" className={buttonClassName}>
        {buttonLabel}
      </button>
    </form>
  );
}
