-- Survivor end-of-season tiebreaker survey.
--
-- When more than one entry is still alive after the SEC Championship, the
-- remaining entries vote on (1) splitting the pot (must be unanimous),
-- (2) their top-3 ranked tiebreaker formats, and (3) the guaranteed payout
-- amount used if a "guaranteed payout" format wins. One vote per alive
-- entry, editable until the deadline.
--
-- Open/closed state and the deadline live on app_settings so the admin can
-- toggle them; the validation trigger reads them, so the deadline is
-- enforced server-side, not just hidden in the UI.

alter table public.app_settings
  add column if not exists survivor_tiebreaker_open boolean not null default false,
  add column if not exists survivor_tiebreaker_deadline timestamptz;

create table public.survivor_tiebreaker_votes (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null unique references public.survivor_entries(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  split_pot boolean not null,
  rank_1 text not null,
  rank_2 text not null,
  rank_3 text not null,
  guaranteed_amount integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint survivor_tiebreaker_votes_rank_values check (
    rank_1 in ('elim_wta', 'elim_guaranteed', 'pickem_wta', 'pickem_tiered', 'pickem_guaranteed')
    and rank_2 in ('elim_wta', 'elim_guaranteed', 'pickem_wta', 'pickem_tiered', 'pickem_guaranteed')
    and rank_3 in ('elim_wta', 'elim_guaranteed', 'pickem_wta', 'pickem_tiered', 'pickem_guaranteed')
  ),
  constraint survivor_tiebreaker_votes_ranks_distinct check (
    rank_1 <> rank_2 and rank_1 <> rank_3 and rank_2 <> rank_3
  ),
  constraint survivor_tiebreaker_votes_amount check (guaranteed_amount in (200, 250, 300))
);

create index survivor_tiebreaker_votes_user_id_idx on public.survivor_tiebreaker_votes(user_id);

-- Validation: the entry must belong to the voter and still be alive, the
-- survey must be open and before its deadline (admins bypass timing so they
-- can record a vote sent by email), and entry/user can't be re-pointed.
create or replace function public.validate_survivor_tiebreaker_vote()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_entry record;
  v_open boolean;
  v_deadline timestamptz;
  v_is_admin boolean := public.is_admin();
begin
  if TG_OP = 'UPDATE' and (NEW.entry_id <> OLD.entry_id or NEW.user_id <> OLD.user_id) then
    raise exception 'A tiebreaker vote cannot be moved to a different entry';
  end if;

  select user_id, status into v_entry from public.survivor_entries where id = NEW.entry_id;
  if not found then
    raise exception 'Survivor entry not found';
  end if;
  if v_entry.user_id <> NEW.user_id then
    raise exception 'That entry does not belong to this user';
  end if;
  if v_entry.status <> 'active' then
    raise exception 'Only entries still alive can vote in the tiebreaker survey';
  end if;

  if not v_is_admin then
    select survivor_tiebreaker_open, survivor_tiebreaker_deadline
      into v_open, v_deadline
    from public.app_settings
    limit 1;
    if not coalesce(v_open, false) then
      raise exception 'The tiebreaker survey is not open';
    end if;
    if v_deadline is not null and now() > v_deadline then
      raise exception 'The tiebreaker survey deadline has passed';
    end if;
  end if;

  NEW.updated_at := now();
  if TG_OP = 'INSERT' then
    NEW.created_at := now();
  end if;
  return NEW;
end;
$function$;

revoke execute on function public.validate_survivor_tiebreaker_vote() from public, anon, authenticated;

create trigger trg_validate_survivor_tiebreaker_vote
  before insert or update on public.survivor_tiebreaker_votes
  for each row execute function public.validate_survivor_tiebreaker_vote();

alter table public.survivor_tiebreaker_votes enable row level security;

-- Votes are private: owner or admin only. No delete policy (votes are
-- edited, not withdrawn; admins can clean up via SQL if ever needed).
create policy survivor_tiebreaker_votes_select on public.survivor_tiebreaker_votes
  for select to authenticated
  using (public.is_admin() or user_id = (select auth.uid()));

create policy survivor_tiebreaker_votes_insert on public.survivor_tiebreaker_votes
  for insert to authenticated
  with check (public.is_admin() or user_id = (select auth.uid()));

create policy survivor_tiebreaker_votes_update on public.survivor_tiebreaker_votes
  for update to authenticated
  using (public.is_admin() or user_id = (select auth.uid()))
  with check (public.is_admin() or user_id = (select auth.uid()));
