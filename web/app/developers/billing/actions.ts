"use server";

import { readDevSession } from "@/lib/devauth";
import {
  razorpayConfigured,
  publicKeyId,
  createSubscription,
  createOrder,
  cancelSubscription,
} from "@/lib/razorpay";
import {
  getUserPlan,
  recordSubscription,
  recordPayment,
  applyPlanToKeys,
  activeSubscriptionId,
} from "@/lib/billing";

export type BillingMode = "recurring" | "onetime";

export type UpgradeResult =
  | { ok: true; mode: "recurring"; subscriptionId: string; keyId: string }
  | { ok: true; mode: "onetime"; orderId: string; amount: number; keyId: string }
  | { ok: false; error: string };

/** Price (in paise) of a one-time Pro month. Defaults to ₹299 to match the recurring
 *  plan; override with RAZORPAY_ONETIME_AMOUNT_PAISE. */
function oneTimeAmountPaise(): number {
  const n = Number(process.env.RAZORPAY_ONETIME_AMOUNT_PAISE);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 29900;
}

/** Start a Pro upgrade. `recurring` = a Razorpay subscription (auto-renews); `onetime`
 *  = a single Order that unlocks Pro for ONE_TIME_DAYS (any card, no e-mandate). Either
 *  way we only *start* checkout here and hand the browser what Checkout.js needs — the
 *  actual plan flip happens later in the webhook (the trusted path), never here. */
export async function startUpgrade(mode: BillingMode = "recurring"): Promise<UpgradeResult> {
  const session = await readDevSession();
  if (!session) return { ok: false, error: "Your session expired — sign in again." };
  if (!razorpayConfigured()) return { ok: false, error: "Billing isn’t configured yet." };

  if ((await getUserPlan(session.sub)) === "pro") {
    return { ok: false, error: "You’re already on Pro." };
  }

  const notes = { user_id: session.sub, email: session.email };
  try {
    if (mode === "onetime") {
      const amount = oneTimeAmountPaise();
      const order = await createOrder(amount, { ...notes, kind: "pro_one_time" });
      await recordPayment(session.sub, order.id, "pro", amount);
      return { ok: true, mode: "onetime", orderId: order.id, amount, keyId: publicKeyId() };
    }
    const planId = process.env.RAZORPAY_PLAN_ID_PRO!;
    const sub = await createSubscription(planId, notes);
    await recordSubscription(session.sub, sub.id, "pro");
    return { ok: true, mode: "recurring", subscriptionId: sub.id, keyId: publicKeyId() };
  } catch (e) {
    console.error("startUpgrade failed:", mode, e);
    return { ok: false, error: "Could not start checkout. Try again." };
  }
}

export type CancelResult = { ok: boolean; error?: string };

/** Cancel the user's subscription immediately. We flip keys back to Free right away for
 *  responsiveness; the webhook will also confirm it. */
export async function cancelPro(): Promise<CancelResult> {
  const session = await readDevSession();
  if (!session) return { ok: false, error: "Your session expired." };
  const subId = await activeSubscriptionId(session.sub);
  if (!subId) return { ok: false, error: "No active subscription found." };
  try {
    await cancelSubscription(subId);
    await applyPlanToKeys(session.sub, "free");
    return { ok: true };
  } catch (e) {
    console.error("cancelPro failed:", e);
    return { ok: false, error: "Could not cancel. Try again." };
  }
}
