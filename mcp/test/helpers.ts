/** Test helpers: build fake fetch implementations returning canned API responses. */

export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A fetch impl that always returns the same response and records the calls it saw. */
export function stubFetch(response: Response | ((url: string) => Response)) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers: Record<string, string> = {};
    const h = init?.headers as Record<string, string> | undefined;
    if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    calls.push({ url, headers });
    return typeof response === "function" ? response(url) : response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

/** A fetch impl that never resolves until its AbortSignal fires (to test timeouts). */
export const hangingFetch = (async (_input: unknown, init?: RequestInit) => {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal as AbortSignal | undefined;
    if (signal) {
      signal.addEventListener("abort", () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      });
    }
  });
}) as unknown as typeof fetch;
