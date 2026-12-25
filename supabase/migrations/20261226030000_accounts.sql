-- When a person last used Notique, written at most once an hour. Empty for everyone until they come back.
alter table public.profiles add column if not exists last_seen_at timestamptz;
