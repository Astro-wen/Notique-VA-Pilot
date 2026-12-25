-- What the VAs write down about a User: how the User likes things, and a word for the next VA. One text per User.
-- It is not a column of profiles, because the User receives that row. Only added, and it can be run again.
create table if not exists public.user_notes (
  agent_id uuid primary key references public.profiles (id) on delete cascade,
  body text not null default '',
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.user_notes enable row level security;
grant all on public.user_notes to service_role;
revoke all on public.user_notes from anon, authenticated;
