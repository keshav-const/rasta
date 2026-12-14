import { verifyWebhookSignature } from "@/lib/razorpay";
import {
  applySubscriptionEvent,
  applyOneTimePlan,
  claimWebhookEvent,
  markWebhookProcessed,
  failWebhookEvent,
} from "@/lib/billing";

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
    // Claim BEFORE applying, but only mark processed AFTER the effect succeeds — so a failed
    // apply (-> 500 -> Razorpay retry) re-attempts instead of being swallowed as a duplicate.
    let claimed: string | null = null;
    if (eventId) {
      const r = await claimWebhookEvent(eventId, sub.id, event.created_at ?? null);
      if (r.outcome === "duplicate") return ack("duplicate");
      if (r.outcome === "in_flight") return ack("in-flight");
      if (!r.isLatest) {
        // Older than an event we already applied — record it as handled, don't regress.
        await markWebhookProcessed(eventId);
        return ack("stale");
      }
      claimed = eventId;
    }
    try {
      await applySubscriptionEvent(sub.id, sub.status, sub.current_end ?? null);
      if (claimed) await markWebhookProcessed(claimed);
    } catch (e) {
      // Log, mark the claim failed (so the retry re-attempts), and 500 so Razorpay retries.
      console.error("razorpay webhook apply failed:", e);
      if (claimed) await failWebhookEvent(claimed);
      return new Response("apply failed", { status: 500 });
    }
  }

  // --- one-time: payment.captured carries the Order id we recorded at checkout ---
  if (event.event === "payment.captured" && pay?.id && pay.order_id) {
    let claimed: string | null = null;
    if (eventId) {
      // Idempotency only (no ordering — a one-time grant can't regress).
      const r = await claimWebhookEvent(eventId, null, event.created_at ?? null);
      if (r.outcome === "duplicate") return ack("duplicate");
      if (r.outcome === "in_flight") return ack("in-flight");
      claimed = eventId;
    }
    try {
      await applyOneTimePlan(pay.order_id, pay.id);
      if (claimed) await markWebhookProcessed(claimed);
    } catch (e) {
      console.error("razorpay webhook (one-time) apply failed:", e);
      if (claimed) await failWebhookEvent(claimed);
      return new Response("apply failed", { status: 500 });
    }
  }

  // Acknowledge everything else so Razorpay doesn't retry events we don't act on.
  return ack("ok");
}
