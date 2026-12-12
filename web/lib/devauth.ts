import "server-only";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { signPayload, verifyPayload } from "./auth";

// Developer-portal session. Identity comes from Supabase Auth (auth.users); the
// session itself is the same Edge-safe signed cookie the admin gate uses, carrying
// the developer's user id + email. Separate cookie + payload from the admin session.

export const DEV_SESSION_COOKIE = "dev_session";
export const DEV_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days (default)
// "Keep me signed in" toggles between a long-lived and a short-lived session.
export const REMEMBER_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days
export const SHORT_MAX_AGE_SEC = 60 * 60 * 24; // 1 day

function sessionSecret(): string {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s) throw new Error("ADMIN_SESSION_SECRET is not set");
  return s;
}

export type DevSession = { sub: string; email: string };
type Payload = DevSession & { exp: number };

export async function createDevSessionToken(
  sub: string,
  email: string,
  maxAgeSec: number = DEV_MAX_AGE_SEC,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + maxAgeSec;
  return signPayload({ sub, email, exp }, sessionSecret());
}

/** Read + verify the developer session cookie (for server components / actions). */
export async function readDevSession(): Promise<DevSession | null> {
  const store = await cookies();
  const p = await verifyPayload<Payload>(store.get(DEV_SESSION_COOKIE)?.value, sessionSecret());
  if (!p || typeof p.exp !== "number" || p.exp <= Math.floor(Date.now() / 1000)) return null;
  return { sub: p.sub, email: p.email };
}

/** Anon auth client — used for signInWithPassword. Account creation uses the
 *  service-role admin client (lib/supabase.ts) instead.
 *
 *  The anon key is read from SUPABASE_ANON_KEY (preferred) with the legacy
 *  NEXT_PUBLIC_SUPABASE_ANON_KEY as a fallback. It MUST be a non-public name:
 *  this client only ever runs server-side, and a NEXT_PUBLIC_ var marked
 *  "Sensitive" in Vercel is withheld from the build-time inline and resolves to
 *  undefined at runtime — which silently breaks every sign-in. A plain runtime
 *  env var sidesteps that entirely. */
function anonKey(): string {
  const k = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!k) {
    throw new Error(
      "SUPABASE_ANON_KEY is not set (needed for password login). Set it in the " +
        "environment — do NOT use a NEXT_PUBLIC_ name marked Sensitive.",
    );
  }
  return k;
}

export function supabaseAuthClient() {
  return createClient(process.env.SUPABASE_URL!, anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
