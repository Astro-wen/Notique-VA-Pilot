-- Client contacts and email as a source.
-- client_contacts: the email addresses and phone numbers on a client's project, several of each, each
--   optionally tied to one person, because couples share a project. Email is matched to a client on these.
--   They are kept off the projects row so they never reach a read-only share link.
-- mailboxes: the mailbox the VA team connected for a user. No mail server address and no key is stored.
-- mail_messages: one row per email already dealt with, so an email is filed once even when it is seen twice.
--   It has no column for a subject or a message text.
-- mail_senders: senders whose name matches a client while their address is on no project yet.
-- Safe to run more than once.

create table if not exists public.client_contacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  agent_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('email', 'phone')),
  -- Email addresses in lower case, phone numbers as +13105550123.
  value text not null check (value = btrim(value) and char_length(value) between 3 and 254),
  person text check (person is null or char_length(person) between 1 and 80),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  -- One address or number belongs to one project per user.
  constraint client_contacts_one_project_per_value unique (agent_id, kind, value)
);
create index if not exists client_contacts_project_idx on public.client_contacts (project_id);

create table if not exists public.mailboxes (
  agent_id uuid primary key references public.profiles (id) on delete cascade,
  provider text not null default 'practice' check (provider in ('practice')),
  -- The user's own address in this mailbox.
  address text not null check (address = lower(btrim(address)) and char_length(address) between 3 and 254),
  status text not null default 'on' check (status in ('on', 'off')),
  -- Set once, on the first connect. Disconnecting and connecting again keeps it.
  connected_at timestamptz not null default now(),
  connected_by uuid references public.profiles (id),
  -- Set while a check is running, so two checks never run side by side.
  sync_started_at timestamptz,
  -- Changed whenever a sender is added to a project, so a running check knows to look once more.
  recheck_token uuid,
  last_sync_at timestamptz,
  last_result jsonb,
  last_error text check (last_error is null or char_length(last_error) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mail_messages (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.profiles (id) on delete cascade,
  message_id text not null check (char_length(message_id) between 1 and 200),
  thread_id text not null check (char_length(thread_id) between 1 and 200),
  -- filing: claimed by a check that is running. filed: part of a conversation.
  -- empty: nothing was left once quoted replies were removed.
  state text not null check (state in ('filing', 'filed', 'empty')),
  project_id uuid references public.projects (id) on delete set null,
  -- Kept as filed with no conversation when the conversation is deleted, so deleted email is never collected again.
  event_id uuid references public.events (id) on delete set null,
  -- The id the conversation gets, written before the conversation exists, so a check that stopped halfway can be tidied up.
  batch_id uuid,
  sent_at timestamptz,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mail_messages_once unique (agent_id, message_id)
);
create index if not exists mail_messages_agent_state_idx on public.mail_messages (agent_id, state);
create index if not exists mail_messages_event_idx on public.mail_messages (event_id);
create index if not exists mail_messages_batch_idx on public.mail_messages (batch_id);

create table if not exists public.mail_senders (
  agent_id uuid not null references public.profiles (id) on delete cascade,
  -- A one way fingerprint of the sender address, so a dismissed sender can be recognised without keeping the address.
  sender_key text not null check (char_length(sender_key) = 64),
  state text not null default 'suggested' check (state in ('suggested', 'dismissed')),
  email text check (email is null or char_length(email) <= 254),
  name text check (name is null or char_length(name) <= 80),
  suggested_project_id uuid references public.projects (id) on delete set null,
  message_count integer not null default 0,
  last_sent_at timestamptz,
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (agent_id, sender_key),
  -- A sender waiting for a decision has an address. A dismissed sender keeps the fingerprint alone.
  constraint mail_senders_kept check (
    (state = 'suggested' and email is not null)
    or (state = 'dismissed' and email is null and name is null and suggested_project_id is null and last_sent_at is null)
  )
);

alter table public.client_contacts enable row level security;
alter table public.mailboxes enable row level security;
alter table public.mail_messages enable row level security;
alter table public.mail_senders enable row level security;
grant all on public.client_contacts, public.mailboxes, public.mail_messages, public.mail_senders to service_role;
revoke all on public.client_contacts, public.mailboxes, public.mail_messages, public.mail_senders from anon, authenticated;
