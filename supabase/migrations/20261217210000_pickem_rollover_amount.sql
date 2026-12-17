-- Weekly Pick'em rollover pot.
-- When no entry goes 6-0, the confirmed pot carries into the next week.
-- The admin records the carried amount (whole dollars) on the receiving week
-- from /admin/pickem/week; the homepage card and /pickem show a "Rollover
-- week" callout and add it to the tentative pot. 0 = no rollover.
-- Existing schedule RLS (public read, admin-only update) covers this column.

alter table public.schedule
  add column if not exists pickem_rollover_amount integer not null default 0
    constraint schedule_pickem_rollover_amount_nonneg check (pickem_rollover_amount >= 0);

comment on column public.schedule.pickem_rollover_amount is
  'Weekly Pick''em: confirmed pot (whole dollars) rolled over into this week from the prior week. 0 = none.';
