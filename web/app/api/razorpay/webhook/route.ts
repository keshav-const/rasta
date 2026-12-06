import { verifyWebhookSignature } from "@/lib/razorpay";
import { applySubscriptionEvent, applyOneTimePlan, claimWebhookEvent } from "@/lib/billing";

function ack(note: string) {
  return new Response(JSON.stringify({ received: true, note }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

// Razorpay webhook — the SOURCE OF TRUTH for plan changes. The browser Checkout flow
// only starts a subscription; this server-to-server callback is what actually flips a
// user to Pro (or back to Free), because it's signed and can't be spoofed by a client.
//
// Configure in the Razorpay dashboard: URL = https://<app>/api/razorpay/webhook,
// secret = RAZORPAY_WEBHOOK_SECRET, events = subscription.* (recurring) AND
// payment.captured (one-time Orders).

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // Must read the RAW body for signature verification — not the parsed JSON.
  const raw = await req.text();
  const signature = req.headers.get("x-razorpay-signature");

  if (!(await verifyWebhookSignature(raw, signature))) {
    return new Response(JSON.stringify({ error: "invalid signature" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  let event: {
    event?: string;
    created_at?: number;
    payload?: {
      subscription?: { entity?: { id?: string; status?: string; current_end?: number } };
      payment?: { entity?: { id?: string; order_id?: string; status?: string } };
    };
  };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("bad json", { status: 400 });
  }

  const sub = event.payload?.subscription?.entity;
  const pay = event.payload?.payment?.entity;
  // Razorpay's per-delivery event id — the idempotency key.
  const eventId = req.headers.get("x-razorpay-event-id");

  // --- recurring: subscription.* carry a subscription entity ---
  if (event.event?.startsWith("subscription.") && sub?.id && sub.status) {
    try {
      // Idempotency + ordering: skip a delivery we've already applied, and skip one
      // that's older than an event we already applied (so a retry/out-of-order
      // delivery can't re-apply or regress the plan). No event id (shouldn't happen
      // from Razorpay) -> best-effort apply.
      if (eventId) {
        const { fresh, isLatest } = await claimWebhookEvent(eventId, sub.id, event.created_at ?? null);
        if (!fresh) return ack("duplicate");
        if (!isLatest) return ack("stale");
      }
      await applySubscriptionEvent(sub.id, sub.status, sub.current_end ?? null);
    } catch (e) {
      // Log and 500 so Razorpay retries, rather than silently dropping a plan change.
      console.error("razorpay webhook apply failed:", e);
      return new Response("apply failed", { status: 500 });
    }
  }

  // --- one-time: payment.captured carries the Order id we recorded at checkout ---
  if (event.event === "payment.captured" && pay?.id && pay.order_id) {
    try {
      // Idempotency only (no ordering — a one-time grant can't regress). subscription_id
      // is null here, so claimWebhookEvent dedups purely on the event id.
      if (eventId) {
        const { fresh } = await claimWebhookEvent(eventId, null, event.created_at ?? null);
        if (!fresh) return ack("duplicate");
      }
      await applyOneTimePlan(pay.order_id, pay.id);
    } catch (e) {
      console.error("razorpay webhook (one-time) apply failed:", e);
      return new Response("apply failed", { status: 500 });
    }
  }

  // Acknowledge everything else so Razorpay doesn't retry events we don't act on.
  return ack("ok");
}
