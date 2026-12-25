-- A User can ask for something that is about no client. Such a request is kept on a card of her own, which no list shows
-- as a client. One User has at most one. Only added, and it can be run again.
alter table public.projects add column if not exists is_own boolean not null default false;
create unique index if not exists projects_own_idx on public.projects (agent_id) where is_own;
