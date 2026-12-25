-- A VA can set the day of a verified promise after its conversation was submitted. The day of a promise is often told later.
-- The same function as in 20261224000000_user_answer_day.sql, and it now also lets the day alone change on an open, verified next step.
-- It only allows more than before. Safe to run more than once.
create or replace function public.guard_fact_change() returns trigger
language plpgsql as $$
declare
  eid uuid;
  st text;
  answer_cols text[] := array['verdict', 'statement', 'verified_by', 'verified_at', 'resolved_at', 'follow_up_date'];
begin
  if tg_op = 'DELETE' then eid := old.event_id; else eid := new.event_id; end if;
  select status into st from public.events where id = eid for share;
  if st is null then
    -- The conversation itself is being deleted.
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if st not in ('submitted', 'escalated') then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'resolved_at') = (to_jsonb(old) - 'resolved_at') then
    return new;
  end if;
  if tg_op = 'UPDATE' and st = 'submitted' and old.section = 'next_steps' and old.verdict in ('approved', 'edited') and old.resolved_at is null
     and (to_jsonb(new) - 'follow_up_date') = (to_jsonb(old) - 'follow_up_date') then
    return new;
  end if;
  if tg_op = 'UPDATE' and st = 'submitted'
     and (to_jsonb(new) - answer_cols) = (to_jsonb(old) - answer_cols)
     and (
       (old.verdict = 'insufficient' and new.verdict in ('approved', 'edited', 'declined'))
       or (old.verdict in ('approved', 'edited', 'declined') and new.verdict = 'insufficient')
     ) then
    return new;
  end if;
  raise exception 'EVENT_LOCKED';
end $$;
