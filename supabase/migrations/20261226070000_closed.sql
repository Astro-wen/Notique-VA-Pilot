-- When an admin closed this account. Empty: it is open. A closed person cannot sign in, and nothing runs for them.
-- It only adds. Safe to run more than once.
alter table public.profiles add column if not exists closed_at timestamptz;
