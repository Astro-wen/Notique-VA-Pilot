-- The notice to the User, and the record that the jobs ran.
-- push_devices: the phones and computers on which a User turned notices on. An endpoint works like an address: it is
--   never logged and never sent to a screen.
-- notifications: becomes the queue as well. A notice waits here until send_at, then one sender takes everything that
--   waits for that User. While it waits it has no channel yet.
-- job_runs: when each job ran last, and which of its steps failed. One row per job, written over each time.
-- It only adds and loosens, so the code of before runs on it. Safe to run more than once.

create table if not exists public.push_devices (
  endpoint text primary key check (endpoint like 'https://%' and char_length(endpoint) <= 2000),
  agent_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index if not exists push_devices_agent_idx on public.push_devices (agent_id);

alter table public.notifications add column if not exists task_id uuid references public.tasks (id) on delete set null;
alter table public.notifications add column if not exists event_id uuid references public.events (id) on delete set null;
-- When it is to leave. Once it left: when it did.
alter table public.notifications add column if not exists send_at timestamptz;
alter table public.notifications alter column channel drop not null;
alter table public.notifications alter column recipient drop not null;
alter table public.notifications drop constraint if exists notifications_channel_check;
alter table public.notifications add constraint notifications_channel_check check (channel in ('email', 'sms', 'push', 'hand'));
alter table public.notifications drop constraint if exists notifications_status_check;
alter table public.notifications add constraint notifications_status_check check (status in ('waiting', 'sending', 'sent', 'failed', 'dropped'));
create index if not exists notifications_due_idx on public.notifications (send_at) where status in ('waiting', 'sending');
create index if not exists notifications_task_idx on public.notifications (task_id);
create index if not exists notifications_event_idx on public.notifications (event_id);

create table if not exists public.job_runs (
  name text primary key,
  ran_at timestamptz not null default now(),
  failed text[] not null default '{}'
);

alter table public.push_devices enable row level security;
alter table public.job_runs enable row level security;
grant all on public.push_devices, public.job_runs to service_role;
revoke all on public.push_devices, public.job_runs from anon, authenticated;
