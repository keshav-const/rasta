import "server-only";
import { supabaseAdmin } from "./supabase";
import { ONE_TIME_DAYS, type PlanId } from "./plans";

// Billing state lives in the `subscriptions` table; the ENFORCED plan is the `plan`
// column on a user's api_keys (which the Go API reads per-request). So "applying" a
// plan = stamping that column. The subscriptions table is the source of truth + audit.

/** A user's effective billing state: the plan plus, for a one-time purchase, when it
 *  lapses (null = recurring subscription or free, no expiry). */
export type PlanState = { plan: PlanId; expiresAt: string | null };

/** The user's current effective plan + expiry. Pro if EITHER an active recurring
 *  subscription (no expiry) OR a paid one-time purchase that hasn't lapsed yet. Checked
 *  in that order so a subscription (ongoing) wins over a one-time grant. */
export async function getUserPlanState(userId: string): Promise<PlanState> {
  const admin = supabaseAdmin();

  // Both lookups are independent, so fire them together and apply precedence below —
  // one round-trip of latency instead of two on every plan check (incl. dashboard load).
  const [{ data: subs, error: subErr }, { data: pays, error: payErr }] = await Promise.all([
    // 1. active recurring subscription -> pro, no expiry (lifetime managed by webhooks)
    admin
      .from("subscriptions")
      .select("plan,status")
      .eq("user_id", userId)
      .in("status", ["active", "authenticated", "charged"])
      .order("created_at", { ascending: false })
      .limit(1),
    // 2. a paid one-time purchase still within its window -> pro until expires_at
    admin
      .from("payments")
      .select("plan,expires_at")
      .eq("user_id", userId)
      .eq("status", "paid")
      .gt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: false })
      .limit(1),
  ]);

  // Never silently fall through to "free" on a DB error — that would downgrade a
  // paying user's view. Surface it so the caller can retry / show an error.
  if (subErr) throw subErr;
  if (subs?.[0]) return { plan: (subs[0].plan as PlanId) ?? "pro", expiresAt: null };

  if (payErr) throw payErr;
  if (pays?.[0]) return { plan: (pays[0].plan as PlanId) ?? "pro", expiresAt: pays[0].expires_at as string };

  return { plan: "free", expiresAt: null };
}

/** The user's current effective plan (without the expiry). */
export async function getUserPlan(userId: string): Promise<PlanId> {
  return (await getUserPlanState(userId)).plan;
}

/** Stamp every one of a user's keys with a plan (and its expiry) — this is what actually
 *  changes what the API enforces. `expiresAt` is null for recurring/free (no expiry) and
 *  a timestamp for a one-time grant; the Go API treats an elapsed expiry as Free. */
export async function applyPlanToKeys(
  userId: string,
  plan: PlanId,
  expiresAt: string | null = null,
): Promise<void> {
  // supabase-js does NOT throw on a failed write — it returns { error }. Check it, or a
  // failed plan flip looks like success and the webhook would ack a change it didn't make.
  const { error } = await supabaseAdmin()
    .from("api_keys")
    .update({ plan, plan_expires_at: expiresAt })
    .eq("user_id", userId);
  if (error) throw error;
}

/** Recompute the user's EFFECTIVE entitlement from all valid grants and stamp their keys
 *  with it (audit P0.4). This is the single, idempotent write path for plan changes: rather
 *  than each webhook stamping its own local view (so a subscription cancel could wipe a
 *  still-valid one-time grant, or a one-time purchase could add an expiry over an active
 *  subscription), every grant/cancel/expiry recomputes `getUserPlanState` — which already
 *  encodes the precedence (active subscription > unexpired one-time > free) — and applies
 *  that. Duplicate and reordered events therefore converge to the same state. */
export async function syncUserEntitlement(userId: string): Promise<PlanState> {
  const state = await getUserPlanState(userId);
  await applyPlanToKeys(userId, state.plan, state.expiresAt);
  return state;
}

/** Record a freshly-created one-time Order (status 'created') so the webhook can map the
 *  captured payment back to this user. Expiry is set later, on capture. */
export async function recordPayment(
  userId: string,
  orderId: string,
  plan: PlanId,
  amountPaise: number,
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("payments")
    .upsert(
      { user_id: userId, razorpay_order_id: orderId, plan, amount_paise: amountPaise, status: "created" },
      { onConflict: "razorpay_order_id" },
    );
  if (error) throw error;
}

/** Apply a captured one-time payment: mark the payment paid, stamp a fresh expiry, and
 *  grant the user's keys the plan until then. Idempotent (re-capture just re-stamps the
 *  same window). Returns matched:false for an order we never recorded (not ours). */
export async function applyOneTimePlan(
  orderId: string,
  paymentId: string,
): Promise<{ matched: boolean }> {
  const admin = supabaseAdmin();
  const { data, error } = await admin
    .from("payments")
    .select("user_id,plan,expires_at")
    .eq("razorpay_order_id", orderId)
    .limit(1);
  if (error) throw error;
  const row = data?.[0];
  if (!row) return { matched: false };

  // Set the window from the first capture; a retry keeps the same expires_at.
  const expiresAt =
    (row.expires_at as string | null) ??
    new Date(Date.now() + ONE_TIME_DAYS * 86_400_000).toISOString();

  const { error: upErr } = await admin
    .from("payments")
    .update({
      status: "paid",
      razorpay_payment_id: paymentId,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq("razorpay_order_id", orderId);
  if (upErr) throw upErr;

  // Recompute from all grants, not just this payment — an active subscription still wins
  // (no expiry), so a one-time purchase never shortens it (audit P0.4).
  await syncUserEntitlement(row.user_id as string);
  return { matched: true };
}

/** Record a freshly-created subscription (status 'created') so the webhook can map the
 *  Razorpay subscription id back to this user later. */
export async function recordSubscription(
  userId: string,
  subscriptionId: string,
  plan: PlanId,
): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("subscriptions")
    .upsert(
      { user_id: userId, razorpay_subscription_id: subscriptionId, plan, status: "created" },
      { onConflict: "razorpay_subscription_id" },
    );
  if (error) throw error;
}

/** Apply a Razorpay subscription event: update the row's status and, as a side effect,
 *  stamp the user's keys with the right plan (pro when active, free when it ends). */
export async function applySubscriptionEvent(
  subscriptionId: string,
  status: string,
  periodEnd: number | null,
): Promise<{ matched: boolean }> {
  const admin = supabaseAdmin();
  const { data, error: selErr } = await admin
    .from("subscriptions")
    .select("user_id,plan")
    .eq("razorpay_subscription_id", subscriptionId)
    .limit(1);
  if (selErr) throw selErr;
  const row = data?.[0];
  if (!row) return { matched: false }; // unknown subscription (not ours) — ignore

  const { error: updErr } = await admin
    .from("subscriptions")
    .update({
      status,
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("razorpay_subscription_id", subscriptionId);
  if (updErr) throw updErr;

  // Recompute from all grants — cancelling/ending this subscription must NOT revoke a
  // separate still-valid one-time purchase, which getUserPlanState falls through to (P0.4).
  await syncUserEntitlement(row.user_id as string);
  return { matched: true };
}

/** The user's active subscription id, if any (for cancel). */
export async function activeSubscriptionId(userId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from("subscriptions")
    .select("razorpay_subscription_id,status")
    .eq("user_id", userId)
    .in("status", ["active", "authenticated", "charged", "created"])
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw error;
  return (data?.[0]?.razorpay_subscription_id as string) ?? null;
}

// A 'processing' claim older than this is treated as abandoned (the worker that claimed it
// crashed or timed out mid-apply) and may be re-claimed by a retry.
const STALE_PROCESSING_MS = 2 * 60 * 1000;

/** Result of trying to claim a webhook delivery for processing:
 *   - "claimed":   we hold the lock; the caller MUST apply the effect and then call
 *                  markWebhookProcessed (or failWebhookEvent on error). `isLatest=false`
 *                  means it's older than an already-applied event (apply should be skipped).
 *   - "duplicate": the effect was already applied for this event id — skip.
 *   - "in_flight": another delivery is mid-apply (and not stale) — skip; it will finish, and
 *                  if it fails the stale-takeover path recovers it on a later retry. */
export type ClaimResult =
  | { outcome: "claimed"; isLatest: boolean }
  | { outcome: "duplicate" }
  | { outcome: "in_flight" };

/** Webhook idempotency + ordering with an explicit lifecycle (audit P0.1). Razorpay retries
 *  deliveries and can deliver out of order. The event id row is claimed as 'processing'
 *  BEFORE the effect runs but is only marked 'processed' AFTER it succeeds — so a failure
 *  (and the resulting retry) re-attempts instead of being swallowed as a duplicate. The
 *  unique PK on event_id serializes concurrent duplicate deliveries. */
export async function claimWebhookEvent(
  eventId: string,
  subscriptionId: string | null,
  eventAt: number | null,
): Promise<ClaimResult> {
  const admin = supabaseAdmin();
  const at = eventAt ? new Date(eventAt * 1000).toISOString() : null;

  // Ordering: is this older than an event we already APPLIED (status='processed') for the
  // same subscription? A still-'processing' event hasn't taken effect, so it doesn't count.
  let isLatest = true;
  if (subscriptionId && at) {
    const { data, error } = await admin
      .from("webhook_events")
      .select("event_at")
      .eq("subscription_id", subscriptionId)
      .eq("status", "processed")
      .order("event_at", { ascending: false })
      .limit(1);
    if (error) throw error;
    const prev = data?.[0]?.event_at as string | undefined;
    if (prev && new Date(prev) > new Date(at)) isLatest = false;
  }

  const nowIso = new Date().toISOString();
  // Claim by inserting a 'processing' row. The PK on event_id is the lock: exactly one
  // concurrent delivery wins the insert; the rest get 23505 and fall through to inspect.
  const { error } = await admin.from("webhook_events").insert({
    event_id: eventId,
    subscription_id: subscriptionId,
    event_at: at,
    status: "processing",
    claimed_at: nowIso,
  });
  if (!error) return { outcome: "claimed", isLatest };
  if ((error as { code?: string }).code !== "23505") throw error;

  // The row already exists — its status decides what this delivery should do.
  const { data: existing, error: selErr } = await admin
    .from("webhook_events")
    .select("status,claimed_at")
    .eq("event_id", eventId)
    .limit(1);
  if (selErr) throw selErr;
  const row = existing?.[0];
  if (!row) return { outcome: "in_flight" }; // vanished in a race; let a later retry handle it
  if (row.status === "processed") return { outcome: "duplicate" };

  // 'processing' or 'failed': re-claim a failed attempt, or a processing row abandoned by a
  // crashed worker (claimed longer ago than the stale threshold). (Apply is idempotent, so
  // even an over-eager re-claim converges to the same state rather than double-granting.)
  const ageMs = Date.now() - new Date(row.claimed_at as string).getTime();
  const reclaimable = row.status === "failed" || ageMs > STALE_PROCESSING_MS;
  if (!reclaimable) return { outcome: "in_flight" };

  const { error: upErr } = await admin
    .from("webhook_events")
    .update({ status: "processing", claimed_at: nowIso })
    .eq("event_id", eventId);
  if (upErr) throw upErr;
  return { outcome: "claimed", isLatest };
}

/** Mark a claimed event's effect as successfully applied (idempotent duplicates skip next time). */
export async function markWebhookProcessed(eventId: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("webhook_events")
    .update({ status: "processed" })
    .eq("event_id", eventId);
  if (error) throw error;
}

/** Mark a claimed event's apply as failed so the next retry re-attempts promptly. Best-effort:
 *  never throws (we're already in the error path and about to 500 for Razorpay to retry). */
export async function failWebhookEvent(eventId: string): Promise<void> {
  try {
    await supabaseAdmin()
      .from("webhook_events")
      .update({ status: "failed" })
      .eq("event_id", eventId);
  } catch {
    // Swallow: the 500 response + Razorpay retry is the real recovery; worst case the row
    // stays 'processing' and the stale-takeover path re-claims it.
  }
}
