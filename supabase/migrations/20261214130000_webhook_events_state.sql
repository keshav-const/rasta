-- Webhook processing state machine (audit P0.1). The original design recorded an event id
-- *before* applying its business effect, so a failure after the record (500 -> Razorpay
-- retry) was deduped as a "duplicate" and the entitlement change was lost forever.
--
-- Add an explicit lifecycle so the record and the effect are decoupled:
--   processing -> claimed (the unique insert is the lock); effect not yet applied
--   processed  -> effect applied successfully; a later delivery is a true duplicate (skip)
--   failed     -> effect threw; a retry is allowed to re-attempt
-- A 'processing' row older than a stale threshold is treated as abandoned and re-claimable,
-- so a crash mid-apply is also recoverable.
alter table webhook_events
    add column if not exists status      text not null default 'processed',
    add column if not exists claimed_at  timestamptz not null default now();

-- Existing rows predate the state machine and were only ever written post-apply, so the
-- safe interpretation is 'processed' (the default above already set that for them).

alter table webhook_events
    drop constraint if exists webhook_events_status_check;
alter table webhook_events
    add constraint webhook_events_status_check
    check (status in ('processing', 'processed', 'failed'));

create index if not exists idx_webhook_events_status
    on webhook_events(status, claimed_at);
