-- A habit link waiting for the installed app to pick it up. iOS opens a
-- home-screen web app (webapp://…) at its start page and drops the link's
-- path and query, so a Shortcut can store the link here first, then open the
-- app, which takes it on launch / when brought to the front.
create table if not exists public.app_links (
  user_id    uuid primary key,
  habit      text not null,
  timer      text,
  created_at timestamptz not null default now()
);

-- Only the API (service role) touches this table.
alter table public.app_links enable row level security;
