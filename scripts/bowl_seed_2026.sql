-- Provisional 2026-27 bowl slate (names / kickoff ET / venue / TV), compiled
-- 2026-12-03 from ESPN's and fbschedules.com's published schedules, before
-- Selection Sunday. Rows are source = 'seed': the CFBD postseason import
-- (bowl-sync, mode "import") matches them by name/kickoff, fills in teams,
-- and overwrites name/kickoff/venue with CFBD's values on first match.
-- Any seed row still unmatched after the import is flagged on /admin/bowl
-- for review — sources disagreed on a couple of games, so verify before
-- opening entries. Teams are intentionally NULL (TBD) here.
--
-- Safe to re-run: skips if any 2026 bowl_games rows already exist.

do $$
begin
  if exists (select 1 from public.bowl_games where season = 2026) then
    raise notice 'bowl_games already has 2026 rows — skipping seed';
    return;
  end if;

  insert into public.bowl_games
    (season, bowl_name, full_name, round, kickoff_time, venue, city, tv_network, included, picks_open, source)
  values
    (2026, 'Celebration Bowl', 'Cricket Celebration Bowl', 'bowl', '2026-12-12 12:00 America/New_York', 'Mercedes-Benz Stadium', 'Atlanta, GA', 'ABC', false, true, 'seed'),
    (2026, 'Salute to Veterans Bowl', 'IS4S Salute to Veterans Bowl', 'bowl', '2026-12-15 17:30 America/New_York', 'Cramton Bowl', 'Montgomery, AL', 'ESPN', true, true, 'seed'),
    (2026, 'Frisco Football Classic', 'Frisco Football Classic', 'bowl', '2026-12-15 21:00 America/New_York', 'Ford Center at The Star', 'Frisco, TX', 'ESPN', true, true, 'seed'),
    (2026, 'Boca Raton Bowl', 'Boca Raton Bowl', 'bowl', '2026-12-18 11:00 America/New_York', 'Flagler Credit Union Stadium', 'Boca Raton, FL', 'ESPN', true, true, 'seed'),
    (2026, 'Gasparilla Bowl', 'Union Home Mortgage Gasparilla Bowl', 'bowl', '2026-12-18 14:30 America/New_York', 'Raymond James Stadium', 'Tampa, FL', 'ESPN', true, true, 'seed'),
    (2026, 'CFP First Round', 'College Football Playoff First Round', 'cfp_r1', '2026-12-18 20:00 America/New_York', 'Campus site', null, 'ESPN', true, true, 'seed'),
    (2026, 'CFP First Round', 'College Football Playoff First Round', 'cfp_r1', '2026-12-19 12:00 America/New_York', 'Campus site', null, 'ABC/ESPN', true, true, 'seed'),
    (2026, 'CFP First Round', 'College Football Playoff First Round', 'cfp_r1', '2026-12-19 15:30 America/New_York', 'Campus site', null, 'TNT/truTV', true, true, 'seed'),
    (2026, 'CFP First Round', 'College Football Playoff First Round', 'cfp_r1', '2026-12-19 19:30 America/New_York', 'Campus site', null, 'TNT/truTV', true, true, 'seed'),
    (2026, 'Myrtle Beach Bowl', 'Myrtle Beach Bowl', 'bowl', '2026-12-21 11:00 America/New_York', 'Brooks Stadium', 'Conway, SC', 'ESPN', true, true, 'seed'),
    (2026, 'Famous Idaho Potato Bowl', 'Famous Idaho Potato Bowl', 'bowl', '2026-12-21 14:30 America/New_York', 'Albertsons Stadium', 'Boise, ID', 'ESPN', true, true, 'seed'),
    (2026, 'Puerto Rico Bowl', 'Sanders Grossman Law Puerto Rico Bowl', 'bowl', '2026-12-22 13:30 America/New_York', 'Juan Ramón Loubriel Stadium', 'Bayamón, PR', 'ESPN', true, true, 'seed'),
    (2026, 'Cure Bowl', 'StaffDNA Cure Bowl', 'bowl', '2026-12-22 17:00 America/New_York', 'Acrisure Bounce House', 'Orlando, FL', 'ESPN', true, true, 'seed'),
    (2026, 'Independence Bowl', 'Radiance Technologies Independence Bowl', 'bowl', '2026-12-22 20:30 America/New_York', 'Independence Stadium', 'Shreveport, LA', 'ESPN', true, true, 'seed'),
    (2026, 'New Orleans Bowl', 'New Orleans Bowl', 'bowl', '2026-12-23 14:00 America/New_York', 'Caesars Superdome', 'New Orleans, LA', 'ESPN', true, true, 'seed'),
    (2026, 'Armed Forces Bowl', 'Lockheed Martin Armed Forces Bowl', 'bowl', '2026-12-23 17:30 America/New_York', 'Amon G. Carter Stadium', 'Fort Worth, TX', 'ESPN', true, true, 'seed'),
    (2026, 'Frisco Bowl', 'Frisco Bowl', 'bowl', '2026-12-23 21:00 America/New_York', 'Ford Center at The Star', 'Frisco, TX', 'ESPN', true, true, 'seed'),
    (2026, 'New Mexico Bowl', 'Isleta New Mexico Bowl', 'bowl', '2026-12-24 14:30 America/New_York', 'University Stadium', 'Albuquerque, NM', 'ESPN', true, true, 'seed'),
    (2026, 'Hawai''i Bowl', 'Sheraton Hawai''i Bowl', 'bowl', '2026-12-24 19:00 America/New_York', 'Clarence T.C. Ching Athletics Complex', 'Honolulu, HI', 'ESPN', true, true, 'seed'),
    (2026, 'Pinstripe Bowl', 'Bad Boy Mowers Pinstripe Bowl', 'bowl', '2026-12-26 12:00 America/New_York', 'Yankee Stadium', 'Bronx, NY', 'ABC', true, true, 'seed'),
    (2026, 'Fenway Bowl', 'Wasabi Fenway Bowl', 'bowl', '2026-12-26 14:00 America/New_York', 'Fenway Park', 'Boston, MA', 'ESPN', true, true, 'seed'),
    (2026, 'Duke''s Mayo Bowl', 'Duke''s Mayo Bowl', 'bowl', '2026-12-26 15:30 America/New_York', 'Bank of America Stadium', 'Charlotte, NC', 'ABC', true, true, 'seed'),
    (2026, '68 Ventures Bowl', '68 Ventures Bowl', 'bowl', '2026-12-26 17:30 America/New_York', 'Hancock Whitney Stadium', 'Mobile, AL', 'ESPN', true, true, 'seed'),
    (2026, 'Cactus Bowl', 'Cactus Bowl', 'bowl', '2026-12-26 19:30 America/New_York', 'Mountain America Stadium', 'Tempe, AZ', 'ABC', true, true, 'seed'),
    (2026, 'Military Bowl', 'Freedom Mortgage Military Bowl', 'bowl', '2026-12-28 14:00 America/New_York', 'Navy-Marine Corps Memorial Stadium', 'Annapolis, MD', 'ESPN', true, true, 'seed'),
    (2026, 'Holiday Bowl', 'Trust & Will Holiday Bowl', 'bowl', '2026-12-28 17:00 America/New_York', 'Snapdragon Stadium', 'San Diego, CA', 'TBD', true, true, 'seed'),
    (2026, 'Birmingham Bowl', 'JLab Birmingham Bowl', 'bowl', '2026-12-29 14:00 America/New_York', 'Protective Stadium', 'Birmingham, AL', 'ESPN', true, true, 'seed'),
    (2026, 'Pop-Tarts Bowl', 'Pop-Tarts Bowl', 'bowl', '2026-12-29 17:30 America/New_York', 'Camping World Stadium', 'Orlando, FL', 'ESPN', true, true, 'seed'),
    (2026, 'Alamo Bowl', 'Valero Alamo Bowl', 'bowl', '2026-12-29 21:00 America/New_York', 'Alamodome', 'San Antonio, TX', 'ESPN', true, true, 'seed'),
    (2026, 'Gator Bowl', 'TaxSlayer Gator Bowl', 'bowl', '2026-12-30 11:30 America/New_York', 'EverBank Stadium', 'Jacksonville, FL', 'ESPN', true, true, 'seed'),
    (2026, 'Music City Bowl', 'Liberty Mutual Music City Bowl', 'bowl', '2026-12-30 15:00 America/New_York', 'Nissan Stadium', 'Nashville, TN', 'ESPN', true, true, 'seed'),
    (2026, 'Fiesta Bowl', 'Vrbo Fiesta Bowl — CFP Quarterfinal', 'cfp_qf', '2026-12-30 19:30 America/New_York', 'State Farm Stadium', 'Glendale, AZ', 'TNT/truTV', true, false, 'seed'),
    (2026, 'ReliaQuest Bowl', 'ReliaQuest Bowl', 'bowl', '2026-12-31 12:00 America/New_York', 'Raymond James Stadium', 'Tampa, FL', 'ESPN', true, true, 'seed'),
    (2026, 'Sun Bowl', 'Old El Paso Sun Bowl', 'bowl', '2026-12-31 14:00 America/New_York', 'Sun Bowl Stadium', 'El Paso, TX', 'CBS', true, true, 'seed'),
    (2026, 'Las Vegas Bowl', 'Las Vegas Bowl', 'bowl', '2026-12-31 15:45 America/New_York', 'Allegiant Stadium', 'Las Vegas, NV', 'ESPN', true, true, 'seed'),
    (2026, 'Texas Bowl', 'Kinder''s Texas Bowl', 'bowl', '2026-12-31 19:30 America/New_York', 'NRG Stadium', 'Houston, TX', 'ESPN', true, true, 'seed'),
    (2026, 'CFP Quarterfinal', 'College Football Playoff Quarterfinal', 'cfp_qf', '2027-01-01 12:00 America/New_York', null, null, 'TNT/truTV', true, false, 'seed'),
    (2026, 'CFP Quarterfinal', 'College Football Playoff Quarterfinal', 'cfp_qf', '2027-01-01 16:00 America/New_York', null, null, 'ABC/ESPN', true, false, 'seed'),
    (2026, 'CFP Quarterfinal', 'College Football Playoff Quarterfinal', 'cfp_qf', '2027-01-01 20:00 America/New_York', null, null, 'ESPN', true, false, 'seed'),
    (2026, 'Citrus Bowl', 'Cheez-It Citrus Bowl', 'bowl', '2027-01-02 12:00 America/New_York', 'Camping World Stadium', 'Orlando, FL', 'ABC', true, true, 'seed'),
    (2026, 'First Responder Bowl', 'SERVPRO First Responder Bowl', 'bowl', '2027-01-02 15:30 America/New_York', 'Gerald J. Ford Stadium', 'Dallas, TX', 'ABC', true, true, 'seed'),
    (2026, 'Liberty Bowl', 'AutoZone Liberty Bowl', 'bowl', '2027-01-02 19:30 America/New_York', 'Simmons Bank Liberty Stadium', 'Memphis, TN', 'ABC', true, true, 'seed'),
    (2026, 'Orange Bowl', 'Capital One Orange Bowl — CFP Semifinal', 'cfp_sf', '2027-01-14 19:30 America/New_York', 'Hard Rock Stadium', 'Miami Gardens, FL', 'TNT/truTV', true, false, 'seed'),
    (2026, 'Sugar Bowl', 'Allstate Sugar Bowl — CFP Semifinal', 'cfp_sf', '2027-01-15 19:30 America/New_York', 'Caesars Superdome', 'New Orleans, LA', 'ABC/ESPN', true, false, 'seed'),
    (2026, 'CFP National Championship', 'College Football Playoff National Championship', 'cfp_final', '2027-01-25 19:30 America/New_York', 'Allegiant Stadium', 'Las Vegas, NV', 'ABC/ESPN', true, false, 'seed');
end $$;
