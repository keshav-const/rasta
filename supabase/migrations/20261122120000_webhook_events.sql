-- Razorpay webhook idempotency + ordering (audit fix 5.2 / 5.3). Razorpay retries
-- deliveries and can deliver out of order, so we record each event id exactly once and
-- track the event time per subscription. The webhook (web/app/api/razorpay/webhook)
-- claims an event via web/lib/billing.ts claimWebhookEvent before applying it: a
-- duplicate event id is a no-op, and an event older than one already applied is skipped
-- so a stale delivery can't regress a user's plan.
create table if not exists webhook_events (
    event_id        text primary key,     -- Razorpay's x-razorpay-event-id (unique per delivery)
    subscription_id text,                  -- sub_xxx this event is about, when any
    event_at        timestamptz,           -- the event's created_at (for ordering)
    received_at     timestamptz not null default now()
);

create index if not exists idx_webhook_events_sub
    on webhook_events(subscription_id, event_at desc);
