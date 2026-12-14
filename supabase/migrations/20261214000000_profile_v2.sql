-- Richer client profile.
-- New sections: motivation, people, properties, timeline. Existing keys stay; only their labels change in the app
-- (needs is shown as Criteria, next_steps as Commitments).
-- tag: a short label inside a section (Must have, Financing, Decision maker, Liked, User ...).
-- subject: who or what the item is about (a person's name, a property address, who made a commitment).
alter table public.facts drop constraint if exists facts_section_check;
alter table public.facts add constraint facts_section_check
  check (section in ('motivation', 'needs', 'budget', 'people', 'properties', 'decisions', 'timeline', 'risks', 'questions', 'next_steps'));
alter table public.facts add column if not exists tag text;
alter table public.facts add column if not exists subject text;
