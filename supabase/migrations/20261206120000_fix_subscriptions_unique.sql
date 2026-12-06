-- Reconcile the live `subscriptions` schema with the intended design (schema-drift fix).
--
-- The live table had drifted from 20261112120000_subscriptions.sql: it carried a
-- UNIQUE(user_id) constraint (never in the migration) and was MISSING the
-- UNIQUE(razorpay_subscription_id) the migration declares inline. Two bugs:
--   1. recordSubscription() upserts ON CONFLICT (razorpay_subscription_id); with no
--      unique constraint on that column Postgres raised 42P10 ("no unique or exclusion
--      constraint matching the ON CONFLICT specification") -> checkout failed with
--      "Could not start checkout".
--   2. UNIQUE(user_id) caps a user at ONE subscription row for life, but the design is
--      one row per Razorpay subscription a user starts (start -> cancel -> re-subscribe),
--      keyed by razorpay_subscription_id. getUserPlan/activeSubscriptionId already select
--      the latest row (order by created_at desc limit 1), so many rows per user is correct.
--
-- Idempotent. Safe on the live DB (table is empty at time of fix; NULL
-- razorpay_subscription_id values don't conflict under a UNIQUE constraint).

-- 1. add the unique the upsert needs (auto-generated name a fresh `unique` inline uses,
--    so a reconciled DB and a from-scratch DB converge on the same constraint)
alter table subscriptions
  drop constraint if exists subscriptions_razorpay_subscription_id_key;
alter table subscriptions
  add constraint subscriptions_razorpay_subscription_id_key unique (razorpay_subscription_id);

-- 2. drop the erroneous one-subscription-per-user unique
alter table subscriptions
  drop constraint if exists subscriptions_user_id_key;
