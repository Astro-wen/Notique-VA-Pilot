-- Who a person can reach at Notique, and how a User reaches her VA.
-- site_settings: one row. The name, mobile number and email shown on the sign in page, so all three are public.
-- profiles.write_to: for a VA, the address Users may write to. It is never filled in from the sign in address.
-- Safe to run more than once.

create table if not exists public.site_settings (
  id boolean primary key default true check (id),
  contact_name text,
  contact_phone text,
  contact_email text,
  updated_at timestamptz not null default now()
);

alter table public.site_settings enable row level security;
grant all on public.site_settings to service_role;
revoke all on public.site_settings from anon, authenticated;

alter table public.profiles add column if not exists write_to text;
