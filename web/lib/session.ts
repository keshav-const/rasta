import "server-only";
import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionToken } from "./auth";

/** Read + verify the admin session cookie. For server components / layouts. */
export async function isAuthenticated(): Promise<boolean> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}

/**
 * Fail-closed authorization guard for privileged Server Actions (audit P0.2).
 *
 * The admin layout + middleware only gate *rendering* the console. A Server Action,
 * though, compiles to a POST endpoint dispatched by action id — the public `next build`
 * includes the `/admin` pages, so those actions are registered in the public deployment's
 * action manifest and a crafted POST could invoke them without ever passing through the
 * `/admin` middleware or layout. Every privileged action must therefore authorize itself.
 *
 * Throws (never returns false) so a caller that forgets to check still fails closed:
 *   1. the admin console must be enabled for this deployment (ADMIN_ENABLED=true), AND
 *   2. the request must carry a valid, unexpired admin session cookie.
 */
export async function requireAdmin(): Promise<void> {
  if (process.env.ADMIN_ENABLED !== "true" || !(await isAuthenticated())) {
    throw new Error("unauthorized");
  }
}
