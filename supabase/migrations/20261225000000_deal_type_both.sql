-- A client may do both, sell one home and buy the next, and a client may be neither, such as somebody who rents.
-- "other" keeps its meaning: nobody has said yet. "neither" is the answer Other.
-- Only the check gets longer. No default and no row changes, and it can be run again.
alter table public.projects
  drop constraint if exists projects_deal_type_check,
  add constraint projects_deal_type_check check (deal_type in ('buyer', 'seller', 'other', 'both', 'neither'));
