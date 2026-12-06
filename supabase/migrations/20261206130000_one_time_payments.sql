-- One-time (non-recurring) Pro purchases (M4 inc 2).
-- Alongside the recurring Subscription path, a user can buy Pro for a FIXED window
-- with a single Razorpay Order payment (any card, no e-mandate). The grant lives on
-- the user's api_keys as plan='pro' + a plan_expires_at; the Go API treats an expired
-- plan as 'free' per-request (no cron needed). Recurring subs leave plan_expires_at
-- NULL (their lifetime is managed by subscription.* webhook events instead).

-- expiry stamp on each key (NULL = no expiry, i.e. recurring or free)
alter table api_keys add column if not exists plan_expires_at timestamptz;

-- audit + idempotency for one-time payments (mirrors `subscriptions` for the Order flow)
create table if not exists payments (
    id            uuid primary key default gen_random_uuid(),
    user_id       uuid not null references auth.users(id) on delete cascade,
    plan          text not null default 'pro',
    razorpay_order_id   text unique,        -- order_xxx (the upsert/lookup key)
    razorpay_payment_id text,               -- pay_xxx, set on capture
    amount_paise  integer not null,
    status        text not null default 'created',   -- created | paid | failed
    expires_at    timestamptz,              -- when the granted plan lapses (set on capture)
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now()
);

create index if not exists idx_payments_user on payments(user_id);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'payments_plan_check') then
    alter table payments add constraint payments_plan_check check (plan in ('pro','enterprise'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payments_status_check') then
    alter table payments add constraint payments_status_check check (status in ('created','paid','failed'));
  end if;
end $$;
