-- Login throttle store. The developer-portal login action records a row per FAILED
-- sign-in and refuses once an email exceeds MAX_LOGIN_FAILS within LOGIN_WINDOW_MIN
-- (see web/app/developers/actions.ts). A successful login or password reset deletes the
-- email's rows. The check is fail-open, so this table being unavailable never locks a
-- user out — it only weakens the throttle.

create table if not exists public.login_attempts (
  id           bigserial primary key,
  email        text not null,
  ip           text,
  attempted_at timestamptz not null default now()
);

-- The hot query is "count fails for this email since <time>".
create index if not exists idx_login_attempts_email_time
  on public.login_attempts (email, attempted_at desc);
