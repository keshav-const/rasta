import "server-only";
import { supabaseAdmin } from "./supabase";
import type { PlanId } from "./plans";

// Billing state lives in the `subscriptions` table; the ENFORCED plan is the `plan`
// column on a user's api_keys (which the Go API reads per-request). So "applying" a
// plan = stamping that column. The subscriptions table is the source of truth + audit.

const ACTIVE = new Set(["active", "authenticated", "charged"]);

/** The user's current effective plan: 'pro'/'enterprise' if they have an active
 *  subscription, else 'free'. */
export async function getUserPlan(userId: string): Promise<PlanId> {
  const { data, error } = await supabaseAdmin()
    .from("subscriptions")
    .select("plan,status")
    .eq("user_id", userId)
    .in("status", ["active", "authenticated", "charged"])
    .order("created_at", { ascending: false })
    .limit(1);
  // Never silently fall through to "free" on a DB error — that would downgrade a
  // paying user's view. Surface it so the caller can retry / show an error.
  if (error) throw error;
  const row = data?.[0];
  return (row?.plan as PlanId) ?? "free";
}

/** Stamp every one of a user's keys with a plan — this is what actually changes what
 *  the API enforces. Called from the webhook on activate/cancel. */
export async function applyPlanToKeys(userId: string, plan: PlanId): Promise<void> {
  // supabase-js does NOT throw on a failed write — it returns { error }. Check it, or a
  // failed plan flip looks like success and the webhook would ack a change it didn't make.
  const { error } = await supabaseAdmin().from("api_keys").update({ plan }).eq("user_id", userId);
  if (error) throw error;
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

  const plan = (row.plan as PlanId) ?? "pro";
  await applyPlanToKeys(row.user_id as string, ACTIVE.has(status) ? plan : "free");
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

/** Webhook idempotency + ordering. Razorpay retries deliveries and can deliver out of
 *  order, so we record each event id exactly once and report whether this delivery is
 *  the newest we've seen for the subscription. `fresh=false` -> already processed (skip);
 *  `isLatest=false` -> an older event than one we already applied (skip, don't regress). */
export async function claimWebhookEvent(
  eventId: string,
  subscriptionId: string | null,
  eventAt: number | null,
): Promise<{ fresh: boolean; isLatest: boolean }> {
  const admin = supabaseAdmin();
  const at = eventAt ? new Date(eventAt * 1000).toISOString() : null;

  // Is this older than an event we already processed for the same subscription?
  let isLatest = true;
  if (subscriptionId && at) {
    const { data, error } = await admin
      .from("webhook_events")
      .select("event_at")
      .eq("subscription_id", subscriptionId)
      .order("event_at", { ascending: false })
      .limit(1);
    if (error) throw error;
    const prev = data?.[0]?.event_at as string | undefined;
    if (prev && new Date(prev) > new Date(at)) isLatest = false;
  }

  // Record the event id. A unique-violation (23505) means we've already handled this
  // exact delivery -> idempotent no-op.
  const { error } = await admin
    .from("webhook_events")
    .insert({ event_id: eventId, subscription_id: subscriptionId, event_at: at });
  if (error) {
    if ((error as { code?: string }).code === "23505") return { fresh: false, isLatest };
    throw error;
  }
  return { fresh: true, isLatest };
}
