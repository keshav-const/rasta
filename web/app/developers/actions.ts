"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { mintApiKey } from "@/lib/apikey";
import { getUserPlanState } from "@/lib/billing";
import {
  supabaseAuthClient,
  createDevSessionToken,
  readDevSession,
  DEV_SESSION_COOKIE,
  REMEMBER_MAX_AGE_SEC,
  SHORT_MAX_AGE_SEC,
} from "@/lib/devauth";

const DASHBOARD = "/developers/dashboard";

// Login throttle: at most this many failed attempts per email within the window before
// we start refusing. Backed by the `login_attempts` table. Fail-OPEN — a DB hiccup must
// never lock everyone out of their account.
const MAX_LOGIN_FAILS = 5;
const LOGIN_WINDOW_MIN = 15;

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim();
}

/** How many failed logins this email has racked up in the window. Fail-open (returns 0 on
 *  error) so infra problems can't lock a user out. */
async function recentLoginFails(email: string): Promise<number> {
  try {
    const since = new Date(Date.now() - LOGIN_WINDOW_MIN * 60_000).toISOString();
    const { count, error } = await supabaseAdmin()
      .from("login_attempts")
      .select("id", { count: "exact", head: true })
      .eq("email", email)
      .gte("attempted_at", since);
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

async function recordLoginFail(email: string): Promise<void> {
  try {
    await supabaseAdmin().from("login_attempts").insert({ email, ip: await clientIp() });
  } catch {
    /* best-effort; never block the response on the throttle write */
  }
}

async function clearLoginFails(email: string): Promise<void> {
  try {
    await supabaseAdmin().from("login_attempts").delete().eq("email", email);
  } catch {
    /* best-effort */
  }
}

// Signup abuse control (audit P0.5): cap account-creation attempts per IP in a window, on
// top of the email-ownership gate below. Reuses the login_attempts table with a reserved
// non-email sentinel so it never collides with a real account's login throttle.
const SIGNUP_SENTINEL = "__signup__";
const MAX_SIGNUPS_PER_IP = 5;
const SIGNUP_WINDOW_MIN = 60;

async function recentSignups(ip: string): Promise<number> {
  try {
    const since = new Date(Date.now() - SIGNUP_WINDOW_MIN * 60_000).toISOString();
    const { count, error } = await supabaseAdmin()
      .from("login_attempts")
      .select("id", { count: "exact", head: true })
      .eq("email", SIGNUP_SENTINEL)
      .eq("ip", ip)
      .gte("attempted_at", since);
    if (error) return 0; // fail-open: a throttle hiccup must not block all signups
    return count ?? 0;
  } catch {
    return 0;
  }
}

async function recordSignup(ip: string): Promise<void> {
  try {
    await supabaseAdmin().from("login_attempts").insert({ email: SIGNUP_SENTINEL, ip });
  } catch {
    /* best-effort */
  }
}
// Self-serve cap: one developer can hold at most this many ACTIVE keys. Caps the
// blast radius of a leaked account and keeps bulk-key minting (an abuse vector)
// off the table. Revoking frees a slot.
const MAX_ACTIVE_KEYS = 10;

async function startSession(sub: string, email: string, remember = true) {
  const maxAge = remember ? REMEMBER_MAX_AGE_SEC : SHORT_MAX_AGE_SEC;
  const store = await cookies();
  store.set(DEV_SESSION_COOKIE, await createDevSessionToken(sub, email, maxAge), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
}

export async function signup(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email.includes("@") || password.length < 8) {
    redirect("/developers/signup?error=invalid");
  }

  // Per-IP signup throttle (abuse control) before any account write.
  if ((await recentSignups(await clientIp())) >= MAX_SIGNUPS_PER_IP) {
    redirect("/developers/signup?error=throttled");
  }

  // Create the account UNCONFIRMED — crucially NO session is issued here. Credentials
  // (and API keys, which require a session) are only unlocked after the person proves they
  // own the inbox via the emailed code in verifySignup() below (audit P0.5). This replaces
  // the old email_confirm:true path, which minted a usable account for any unowned email.
  const { data, error } = await supabaseAdmin().auth.admin.createUser({
    email,
    password,
    email_confirm: false,
  });

  if (error && !error.message.toLowerCase().includes("already")) {
    redirect("/developers/signup?error=failed");
  }
  await recordSignup(await clientIp());

  // Email a one-time code to prove ownership. For an account that already exists this is a
  // passwordless sign-in to the real owner (they alone receive the code), so it neither
  // leaks that the email is taken nor lets the new password apply to someone else's account.
  try {
    await supabaseAuthClient().auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
  } catch {
    /* swallow — the verify page is shown regardless, so existence can't be probed */
  }

  redirect(`/developers/verify?email=${encodeURIComponent(email)}`);
}

/** Step 2 of signup: verify the emailed code proves inbox ownership, then start the session.
 *  No session (and therefore no API key) exists until this succeeds (audit P0.5). */
export async function verifySignup(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = String(formData.get("code") ?? "").trim();
  const back = `/developers/verify?email=${encodeURIComponent(email)}`;

  // Supabase email OTP length is configurable (6–10 digits).
  if (!email.includes("@") || !/^\d{6,10}$/.test(code)) {
    redirect(`${back}&error=invalid`);
  }

  // The code can arrive from either email flow, which need DIFFERENT verifyOtp types:
  //  - a brand-new (still unconfirmed) account gets the "Confirm sign up" email -> type "signup"
  //  - an already-confirmed account gets a passwordless "Magic link or OTP" email -> type "email"
  // We don't know (and deliberately don't reveal) which case this is, so try signup first and
  // fall back to email. Either success proves inbox ownership.
  const client = supabaseAuthClient();
  let res = await client.auth.verifyOtp({ email, token: code, type: "signup" });
  if (res.error || !res.data.user) {
    res = await client.auth.verifyOtp({ email, token: code, type: "email" });
  }
  if (res.error || !res.data.user) {
    redirect(`${back}&error=code`);
  }

  await startSession(res.data.user.id, email, true);
  redirect("/developers/dashboard");
}

/** Re-send the signup verification code (from the verify page). */
export async function resendSignupCode(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (email.includes("@")) {
    try {
      await supabaseAuthClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    } catch {
      /* swallow — generic response regardless */
    }
  }
  redirect(`/developers/verify?email=${encodeURIComponent(email)}&sent=1`);
}

export async function login(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const remember = formData.get("remember") != null;

  // Throttle brute force: too many recent failures for this email -> refuse without even
  // hitting Supabase. Fail-open (recentLoginFails returns 0 on any DB error).
  if ((await recentLoginFails(email)) >= MAX_LOGIN_FAILS) {
    redirect("/developers/login?error=throttled");
  }

  const { data, error } = await supabaseAuthClient().auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    // Keep the USER-facing message generic (no account enumeration), but log the
    // REAL cause server-side — a config error ("Invalid API key") looks identical
    // to a bad password to the user, and silently masking it cost real debug time.
    console.error("dev login failed:", error?.status, error?.message);
    await recordLoginFail(email);
    redirect("/developers/login?error=1");
  }
  // Clearing the throttle isn't on the critical path — run it after the response so the
  // user isn't waiting on an extra Supabase round-trip before the redirect.
  after(() => clearLoginFails(email));
  await startSession(data.user.id, email, remember);
  redirect("/developers/dashboard");
}

// --- Password reset (forgot -> emailed one-time code -> set new password) ------------
// The portal has no transactional-email infra of its own, so recovery rides on Supabase
// Auth: resetPasswordForEmail sends the account a one-time code (the Supabase "Reset
// Password" email template must include {{ .Token }}), and verifyOtp proves the person
// holds the inbox. Ownership proven, we set the new password with the service role.

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (email.includes("@")) {
    // Fire-and-forget; we deliberately ignore the outcome so the response can't be used
    // to tell whether an account exists (no enumeration).
    try {
      await supabaseAuthClient().auth.resetPasswordForEmail(email);
    } catch {
      /* swallow — same generic response either way */
    }
  }
  redirect(`/developers/reset?sent=1&email=${encodeURIComponent(email)}`);
}

export async function resetPassword(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = String(formData.get("code") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const back = `/developers/reset?email=${encodeURIComponent(email)}`;

  // Supabase's email OTP length is configurable (6–10 digits); accept the whole range
  // rather than hard-coding 6, so the form keeps working whatever the dashboard is set to.
  if (!email.includes("@") || !/^\d{6,10}$/.test(code) || password.length < 8) {
    redirect(`${back}&error=invalid`);
  }

  // Verify the one-time code proves inbox ownership.
  const { data, error } = await supabaseAuthClient().auth.verifyOtp({
    email,
    token: code,
    type: "recovery",
  });
  if (error || !data.user) {
    redirect(`${back}&error=code`);
  }

  // Ownership proven -> set the new password with the service role.
  const { error: upErr } = await supabaseAdmin().auth.admin.updateUserById(data.user.id, {
    password,
  });
  if (upErr) {
    redirect(`${back}&error=failed`);
  }

  await clearLoginFails(email); // a successful reset clears any throttle
  await startSession(data.user.id, email, true);
  redirect("/developers/dashboard");
}

export async function logout() {
  const store = await cookies();
  store.delete(DEV_SESSION_COOKIE);
  redirect("/developers/login");
}

// --- API key management (M3 inc 2) -------------------------------------------
// The Next app owns key issuance because it has the service_role (RLS-bypassing)
// Postgres client; the Go API only ever READS api_keys to resolve a key -> plan.
// Identity always comes from the session cookie, never from client-supplied form
// data — a Server Action is a public POST endpoint, so ownership is enforced here.

export type CreateKeyResult =
  | { ok: true; rawKey: string; prefix: string }
  | { ok: false; error: string };

/** useActionState signature: (prevState, formData). Returns the raw key ONCE. */
export async function createKey(
  _prev: CreateKeyResult | null,
  formData: FormData,
): Promise<CreateKeyResult> {
  const session = await readDevSession();
  if (!session) return { ok: false, error: "Your session expired — sign in again." };

  const name = String(formData.get("name") ?? "").trim().slice(0, 60) || "default";
  const admin = supabaseAdmin();

  // Enforce the per-developer active-key cap (scoped to THIS user's id).
  const { count, error: countErr } = await admin
    .from("api_keys")
    .select("id", { count: "exact", head: true })
    .eq("user_id", session.sub)
    .is("revoked_at", null);
  if (countErr) return { ok: false, error: "Could not create key. Try again." };
  if ((count ?? 0) >= MAX_ACTIVE_KEYS) {
    return { ok: false, error: `You can have ${MAX_ACTIVE_KEYS} active keys. Revoke one first.` };
  }

  const { raw, hash, prefix } = await mintApiKey();
  // Keys inherit the ACCOUNT's current plan AND its expiry — so a Pro user's new keys
  // get Pro limits immediately, and a one-time grant's key carries the same lapse date
  // the Go API enforces. Storing only the hash means the raw key below is the one and
  // only time it is ever visible.
  const { plan, expiresAt } = await getUserPlanState(session.sub);
  const { error } = await admin.from("api_keys").insert({
    user_id: session.sub,
    owner_email: session.email,
    name,
    key_hash: hash,
    key_prefix: prefix,
    plan,
    plan_expires_at: expiresAt,
    scopes: [],
  });
  if (error) return { ok: false, error: "Could not create key. Try again." };

  revalidatePath(DASHBOARD); // re-render the list in the same response
  return { ok: true, rawKey: raw, prefix };
}

/** Soft-delete (set revoked_at). A revoked key stops authenticating immediately
 *  because the Go lookup index is partial on `revoked_at is null`. */
export async function revokeKey(formData: FormData) {
  const session = await readDevSession();
  if (!session) return;
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  // Ownership-scoped: the id comes from the client, so we only touch a row that is
  // BOTH that id AND owned by the signed-in user — one developer can never revoke
  // another's key by POSTing an arbitrary id.
  await supabaseAdmin()
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", session.sub)
    .is("revoked_at", null);
  revalidatePath(DASHBOARD);
}
