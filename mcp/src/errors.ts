/**
 * Typed errors + HTTP-status → human message mapping (DESIGN.md §6.2).
 *
 * Tool handlers translate these into MCP `isError` tool results (a clear message, never a
 * thrown stack). The free-tier teaser vs full evidence is NOT an error — it sets a flag.
 */

export type KhojErrorKind =
  | "invalid_parameter" // 400
  | "not_found" // 404
  | "rate_limited" // 429
  | "unauthorized" // 401/403
  | "unreachable"; // 5xx / timeout / network

export class KhojApiError extends Error {
  readonly kind: KhojErrorKind;
  readonly status?: number;
  /** Retry-After seconds, when the API supplies it on a 429. */
  readonly retryAfter?: number;
  /** For ambiguous 404s: candidate list surfaced from `meta`. */
  readonly candidates?: Array<{ city: string; slug: string; name: string }>;

  constructor(
    kind: KhojErrorKind,
    message: string,
    opts: {
      status?: number;
      retryAfter?: number;
      candidates?: Array<{ city: string; slug: string; name: string }>;
    } = {},
  ) {
    super(message);
    this.name = "KhojApiError";
    this.kind = kind;
    this.status = opts.status;
    this.retryAfter = opts.retryAfter;
    this.candidates = opts.candidates;
  }
}

/** Map an HTTP status (with optional parsed body/headers) to a KhojApiError. */
export function errorFromResponse(
  status: number,
  body: unknown,
  headers?: { retryAfter?: string | null },
): KhojApiError {
  const detail = extractDetail(body);

  if (status === 400) {
    return new KhojApiError("invalid_parameter", `Invalid argument${detail ? `: ${detail}` : "."}`, {
      status,
    });
  }
  if (status === 401 || status === 403) {
    return new KhojApiError(
      "unauthorized",
      "The Khoj API rejected the API key (missing, invalid, or revoked).",
      { status },
    );
  }
  if (status === 404) {
    const candidates = extractCandidates(body);
    const base = "No such place or city.";
    return new KhojApiError("not_found", base, { status, candidates });
  }
  if (status === 429) {
    const retryAfter = parseRetryAfter(headers?.retryAfter);
    const when = retryAfter ? ` Retry after ${retryAfter}s.` : "";
    return new KhojApiError("rate_limited", `Rate limited by the Khoj API.${when}`, {
      status,
      retryAfter,
    });
  }
  // 5xx and anything else.
  return new KhojApiError(
    "unreachable",
    `The Khoj API returned an error (HTTP ${status})${detail ? `: ${detail}` : "."}`,
    { status },
  );
}

/** A network failure / timeout (no HTTP response at all). */
export function unreachable(reason: string): KhojApiError {
  return new KhojApiError("unreachable", `The Khoj API is unreachable right now (${reason}).`);
}

function extractDetail(body: unknown): string | undefined {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const err = b.error ?? b.message ?? b.detail;
    if (typeof err === "string") return err;
    if (err && typeof err === "object") {
      const e = err as Record<string, unknown>;
      if (typeof e.message === "string") return e.message;
    }
  }
  return undefined;
}

function extractCandidates(
  body: unknown,
): Array<{ city: string; slug: string; name: string }> | undefined {
  if (body && typeof body === "object") {
    const meta = (body as Record<string, unknown>).meta;
    if (meta && typeof meta === "object") {
      const c = (meta as Record<string, unknown>).candidates;
      if (Array.isArray(c)) return c as Array<{ city: string; slug: string; name: string }>;
    }
  }
  return undefined;
}

function parseRetryAfter(v: string | null | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}
