-- Two VAs can work on one ticket, so a first draft remembers who changed it last. Null for a draft nobody has changed,
-- and for one that was changed before this. Only added, and it can be run again.
alter table public.task_drafts add column if not exists edited_by uuid references public.profiles (id) on delete set null;
