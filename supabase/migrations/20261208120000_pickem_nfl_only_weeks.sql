-- NFL-only Pick'em weeks (NFL Weeks 14-18). Apply ONLY after the Claude Code
-- change that filters Survivor/dashboard schedule queries to league = 'cfb'
-- is merged and deployed, otherwise these rows show up as empty Survivor weeks.
--
-- week_number 16-20 continues the 2026 season sequence (CFBD's regular-season
-- calendar ends at week 15, and cfbd-sync only upserts regular-season weeks,
-- so it will never touch these rows). Pick'em's current week comes from
-- app_settings.current_week_id, not dates; start/end are Tue 12:00 UTC to Tue,
-- matching nfl-sync's import window, and only matter for display.

insert into public.schedule (season, week_number, label, start_date, end_date, league, nfl_week)
values
  (2026, 16, 'NFL Week 14', '2026-12-08', '2026-12-15', 'nfl', 14),
  (2026, 17, 'NFL Week 15', '2026-12-15', '2026-12-22', 'nfl', 15),
  (2026, 18, 'NFL Week 16', '2026-12-22', '2026-12-29', 'nfl', 16),
  (2026, 19, 'NFL Week 17', '2026-12-29', '2027-01-05', 'nfl', 17),
  (2026, 20, 'NFL Week 18', '2027-01-05', '2027-01-12', 'nfl', 18)
on conflict (season, week_number) do nothing;
