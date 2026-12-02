-- OPTIONAL FALLBACK. NOT a migration and NOT applied by default.
-- DO NOT RUN THIS FILE DIRECTLY against a database that already has 0002 and 0003 applied.
-- The two `drop constraint` statements below are commented out on purpose. If you run the
-- statements as they are, the plain foreign keys are added NEXT TO the composite ones, and the
-- composite `on delete set null (world_id)` keys remain. When you copy this file into a reviewed
-- migration for a PostgreSQL below 15 project, UNCOMMENT both `drop constraint` lines first (and
-- remove the composite constraint from 0002 and 0003 in that project's copy so they never run).
-- The trigger also needs the P16.2 `worlds` select policy so RLS shows the caller their own worlds.
--
-- Use only if the project's PostgreSQL is older than 15, where
--   foreign key (world_id, user_id) references worlds (id, user_id) on delete set null (world_id)
-- is a syntax error (design 4.2, R-14.1 AC8). The owner confirms the version in P16.5 with
--   select version();
-- On PostgreSQL 15 or later do not apply this file.
--
-- How to use it: do NOT run 0002 and 0003 unchanged on an old server. Replace the
-- `foreign key (world_id, user_id) ... on delete set null (world_id)` constraint in
-- provenance_events (0002) and world_backups (0003) with the plain foreign key and trigger below,
-- as a reviewed new migration file, then continue the numbered order. The file stays outside
-- supabase/migrations so the numbered-order lint is not affected.
--
-- Behaviour: a plain foreign key on world_id alone nulls only world_id when the world is deleted
-- (user_id is untouched). A trigger restores the owner consistency that the composite key gave:
-- a non-null world_id must belong to the same user_id. No SECURITY DEFINER, no counting.

-- Plain foreign keys (replace the composite ones; constraint names match the migrations).
-- alter table public.provenance_events drop constraint if exists provenance_events_world_owner_fkey;
-- alter table public.world_backups drop constraint if exists world_backups_world_owner_fkey;
alter table public.provenance_events
  add constraint provenance_events_world_fkey foreign key (world_id)
  references public.worlds (id) on delete set null;
alter table public.world_backups
  add constraint world_backups_world_fkey foreign key (world_id)
  references public.worlds (id) on delete set null;

-- Runs as the invoker. The caller's RLS lets them see only their own worlds, so a world that
-- belongs to someone else is not found and the row is rejected.
create or replace function public.require_world_owner_match()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.world_id is not null
     and not exists (
       select 1 from public.worlds w
       where w.id = new.world_id and w.user_id = new.user_id
     ) then
    raise exception 'world_id does not belong to user_id'
      using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger provenance_events_world_owner
  before insert or update of world_id, user_id on public.provenance_events
  for each row execute function public.require_world_owner_match();
create trigger world_backups_world_owner
  before insert or update of world_id, user_id on public.world_backups
  for each row execute function public.require_world_owner_match();
