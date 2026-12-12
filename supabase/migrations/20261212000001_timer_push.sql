-- Background notifications for timer sounds.
--
-- push_subscriptions: one row per browser/device that turned notifications on.
-- scheduled_pushes:   the timer alerts a running timer will reach, written when
--                     the timer starts or resumes, removed when it pauses/stops.
-- A pg_cron job checks every 5 seconds and, only when an alert is due, asks the
-- API to send it (the API holds the VAPID keys needed to sign web pushes).

create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

create table if not exists public.scheduled_pushes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  habit_id   text not null,
  endpoint   text not null,
  fire_at    timestamptz not null,
  title      text not null,
  body       text not null default '',
  tag        text,
  url        text,
  sent_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists scheduled_pushes_due_idx on public.scheduled_pushes (fire_at) where sent_at is null;
create index if not exists scheduled_pushes_habit_idx on public.scheduled_pushes (user_id, habit_id);

-- Only the API (service role) touches these tables.
alter table public.push_subscriptions enable row level security;
alter table public.scheduled_pushes enable row level security;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- To point at a different API, re-run this with the new URL. An optional vault
-- secret named push_cron_secret is sent as a bearer token; set the same value
-- as PUSH_CRON_SECRET on the API to require it.
select cron.schedule(
  'north-timer-push',
  '5 seconds',
  $job$
  select net.http_post(
    url := 'https://north-api-rho.vercel.app/cron/push',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'push_cron_secret' limit 1), '')
    ),
    timeout_milliseconds := 9000
  )
  where exists (
    select 1 from public.scheduled_pushes where sent_at is null and fire_at <= now()
  );
  $job$
);
