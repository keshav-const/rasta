/**
 * Thin, typed HTTP client for the Khoj `/v1` API (DESIGN.md D3).
 *
 * Responsibilities only: build the request, attach auth, enforce a timeout, unwrap the
 * `{data, meta}` envelope, and convert failures into typed KhojApiError. No business logic,
 * no caching — all of that lives in the Go API.
 */
import { KhojApiError, errorFromResponse, unreachable } from "./errors.js";
import type { City, Envelope, Meta, PlaceDetail, PlaceRow, Stats } from "./types.js";

const DEFAULT_BASE = "https://khoj-ibli.onrender.com";
const DEFAULT_TIMEOUT_MS = 12_000;

export interface KhojClientOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Injectable for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface Page<T> {
  data: T;
  meta?: Meta;
}

/** Query params accepted by GET /v1/places and /v1/entities (superset). */
export type ListParams = Record<string, string | number | boolean | undefined>;

export class KhojClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: KhojClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? process.env.KHOJ_API_BASE ?? DEFAULT_BASE).replace(/\/+$/, "");
    this.apiKey = opts.apiKey ?? process.env.KHOJ_API_KEY ?? undefined;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    if (typeof this.fetchImpl !== "function") {
      throw new Error("global fetch is unavailable — Node 18+ is required.");
    }
  }

  /** True when a caller API key is configured (affects teaser vs full evidence). */
  get hasApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  private async get<T>(path: string, params: ListParams = {}): Promise<Page<T>> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), { headers, signal: controller.signal });
    } catch (e) {
      const reason = e instanceof Error && e.name === "AbortError" ? "timeout" : "network error";
      throw unreachable(reason);
    } finally {
      clearTimeout(timer);
    }

    let body: unknown = undefined;
    const text = await res.text().catch(() => "");
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    }

    if (!res.ok) {
      throw errorFromResponse(res.status, body, { retryAfter: res.headers.get("retry-after") });
    }
    if (!body || typeof body !== "object" || !("data" in (body as object))) {
      throw unreachable("unexpected response shape");
    }
    const env = body as Envelope<T>;
    return { data: env.data, meta: env.meta };
  }

  // --- Endpoint methods ------------------------------------------------------

  stats(): Promise<Page<Stats>> {
    return this.get<Stats>("/v1/stats");
  }

  places(params: ListParams): Promise<Page<PlaceRow[]>> {
    return this.get<PlaceRow[]>("/v1/places", params);
  }

  place(slug: string, city?: string): Promise<Page<PlaceDetail>> {
    return this.get<PlaceDetail>(`/v1/places/${encodeURIComponent(slug)}`, city ? { city } : {});
  }

  cities(params: ListParams): Promise<Page<City[]>> {
    return this.get<City[]>("/v1/cities", params);
  }

  entities(params: ListParams): Promise<Page<PlaceRow[]>> {
    return this.get<PlaceRow[]>("/v1/entities", params);
  }

  /** Fire-and-forget warm-up for the Render cold start (DESIGN.md §6.4). Never throws. */
  async warmUp(): Promise<void> {
    try {
      await this.stats();
    } catch {
      /* ignore — this is best-effort */
    }
  }
}

export { KhojApiError };
