-- Pick'em NFL support (Dec 2026): lets NFL games live in the same games /
-- master_teams / schedule tables as CFB, so every existing Pick'em mechanism
-- (entries, eCount, test entries, rownum exclusions, leaderboard, kickoff
-- lock, grade_pickem_game) works unchanged.
--
-- league = 'cfb' is the default everywhere, so every existing row and every
-- existing writer (cfbd-sync) keeps behaving exactly as before.

alter table public.master_teams
  add column league text not null default 'cfb',
  add column espn_team_id integer,
  add constraint master_teams_league_check check (league in ('cfb', 'nfl')),
  add constraint master_teams_espn_team_id_key unique (espn_team_id);

comment on column public.master_teams.league is
  'cfb or nfl. The 32 NFL rows are seeded below with conference = ''NFL''. Survivor only ever uses conference = ''SEC'' rows.';

alter table public.games
  add column league text not null default 'cfb',
  add column odds_api_event_id text,
  add constraint games_league_check check (league in ('cfb', 'nfl')),
  add constraint games_odds_api_event_id_key unique (odds_api_event_id);

alter table public.schedule
  add column league text not null default 'cfb',
  add column nfl_week integer,
  add constraint schedule_league_check check (league in ('cfb', 'nfl')),
  add constraint schedule_nfl_week_check check (nfl_week between 1 and 18);

comment on column public.schedule.league is
  'cfb = a CFBD calendar week (Survivor + Pickem). nfl = an NFL-only Pickem week; Survivor pages must exclude these.';
comment on column public.schedule.nfl_week is
  'NFL regular-season week whose games belong to this row (set on mixed CFB weeks too, e.g. CFB Week 14 = NFL Week 13). Null = no NFL games.';

-- Guard: a game's two teams must belong to the game's league. Cheap insurance
-- that an NFL team can never end up in a CFB game (and so never near Survivor).
create or replace function public.enforce_game_team_league()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if exists (
    select 1 from public.master_teams t
    where t.id in (new.home_team_id, new.away_team_id)
      and t.league <> new.league
  ) then
    raise exception 'games: home/away teams must belong to league %', new.league;
  end if;
  return new;
end;
$$;

revoke execute on function public.enforce_game_team_league() from public, anon, authenticated;

create trigger games_enforce_team_league
  before insert or update of home_team_id, away_team_id, league on public.games
  for each row execute function public.enforce_game_team_league();

-- This weekend: CFB Week 14 (conference championships) also carries NFL Week 13.
update public.schedule set nfl_week = 13 where season = 2026 and week_number = 14;

-- ---- Odds API ids + NFL team seed ----
comment on column public.games.odds_api_event_id is
  'The Odds API event id (americanfootball_nfl); upsert key for nfl-sync and the score key for pickem-grade''s NFL pass. Null for CFB.';
comment on column public.games.league is
  'cfb (synced from CFBD, keyed on cfbd_game_id) or nfl (synced from The Odds API, keyed on odds_api_event_id).';
comment on column public.master_teams.espn_team_id is
  'ESPN team id; stable seed key for the 32 NFL rows (logos are ESPN CDN, same as CFBD''s). Null for CFB rows.';

create unique index master_teams_nfl_school_name_key
  on public.master_teams (school_name) where league = 'nfl';

insert into public.master_teams
  (league, conference, espn_team_id, school_name, short_name, mascot, logo_url, primary_color, secondary_color)
values
  ('nfl','NFL', 1,'Atlanta Falcons','ATL','Falcons','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/atl.png','#a71930','#000000'),
  ('nfl','NFL', 2,'Buffalo Bills','BUF','Bills','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/buf.png','#00338d','#d50a0a'),
  ('nfl','NFL', 3,'Chicago Bears','CHI','Bears','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/chi.png','#0b1c3a','#e64100'),
  ('nfl','NFL', 4,'Cincinnati Bengals','CIN','Bengals','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/cin.png','#fb4f14','#000000'),
  ('nfl','NFL', 5,'Cleveland Browns','CLE','Browns','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/cle.png','#472a08','#ff3c00'),
  ('nfl','NFL', 6,'Dallas Cowboys','DAL','Cowboys','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/dal.png','#002a5c','#b0b7bc'),
  ('nfl','NFL', 7,'Denver Broncos','DEN','Broncos','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/den.png','#0a2343','#fc4c02'),
  ('nfl','NFL', 8,'Detroit Lions','DET','Lions','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/det.png','#0076b6','#bbbbbb'),
  ('nfl','NFL', 9,'Green Bay Packers','GB','Packers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/gb.png','#204e32','#ffb612'),
  ('nfl','NFL',10,'Tennessee Titans','TEN','Titans','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/ten.png','#4495d2','#001532'),
  ('nfl','NFL',11,'Indianapolis Colts','IND','Colts','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/ind.png','#003b75','#ffffff'),
  ('nfl','NFL',12,'Kansas City Chiefs','KC','Chiefs','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/kc.png','#e31837','#ffb612'),
  ('nfl','NFL',13,'Las Vegas Raiders','LV','Raiders','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/lv.png','#000000','#a5acaf'),
  ('nfl','NFL',14,'Los Angeles Rams','LAR','Rams','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/lar.png','#003594','#ffd100'),
  ('nfl','NFL',15,'Miami Dolphins','MIA','Dolphins','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/mia.png','#008e97','#fc4c02'),
  ('nfl','NFL',16,'Minnesota Vikings','MIN','Vikings','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/min.png','#4f2683','#ffc62f'),
  ('nfl','NFL',17,'New England Patriots','NE','Patriots','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/ne.png','#002a5c','#c60c30'),
  ('nfl','NFL',18,'New Orleans Saints','NO','Saints','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/no.png','#d3bc8d','#000000'),
  ('nfl','NFL',19,'New York Giants','NYG','Giants','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/nyg.png','#003c7f','#c9243f'),
  ('nfl','NFL',20,'New York Jets','NYJ','Jets','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/nyj.png','#115740','#ffffff'),
  ('nfl','NFL',21,'Philadelphia Eagles','PHI','Eagles','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/phi.png','#06424d','#000000'),
  ('nfl','NFL',22,'Arizona Cardinals','ARI','Cardinals','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/ari.png','#a40227','#ffffff'),
  ('nfl','NFL',23,'Pittsburgh Steelers','PIT','Steelers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/pit.png','#000000','#ffb612'),
  ('nfl','NFL',24,'Los Angeles Chargers','LAC','Chargers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/lac.png','#0080c6','#ffc20e'),
  ('nfl','NFL',25,'San Francisco 49ers','SF','49ers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/sf.png','#aa0000','#b3995d'),
  ('nfl','NFL',26,'Seattle Seahawks','SEA','Seahawks','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/sea.png','#002a5c','#69be28'),
  ('nfl','NFL',27,'Tampa Bay Buccaneers','TB','Buccaneers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/tb.png','#bd1c36','#3e3a35'),
  ('nfl','NFL',28,'Washington Commanders','WSH','Commanders','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/wsh.png','#5a1414','#ffb612'),
  ('nfl','NFL',29,'Carolina Panthers','CAR','Panthers','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/car.png','#0085ca','#000000'),
  ('nfl','NFL',30,'Jacksonville Jaguars','JAX','Jaguars','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/jax.png','#007487','#d7a22a'),
  ('nfl','NFL',33,'Baltimore Ravens','BAL','Ravens','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/bal.png','#29126f','#000000'),
  ('nfl','NFL',34,'Houston Texans','HOU','Texans','https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/hou.png','#021018','#eb0028')
on conflict (espn_team_id) do update set
  school_name = excluded.school_name, short_name = excluded.short_name, mascot = excluded.mascot,
  logo_url = excluded.logo_url, primary_color = excluded.primary_color, secondary_color = excluded.secondary_color;
