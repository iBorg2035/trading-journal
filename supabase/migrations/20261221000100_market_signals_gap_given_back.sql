-- Market signals, part 4: Pick 2, asked for on 2026-12-21 (supabase/functions/market-signals/setups.ts):
--   gap_given_back: the open was beyond yesterday's high or low, but the 10:30 price is back across
--   yesterday's close -> the close stays on the gap-fill side (and Hit 5 is off for the day)
-- The cron schedule is unchanged. Safe to re-run.

alter table market_signals drop constraint if exists market_signals_signal_check;
alter table market_signals add constraint market_signals_signal_check check (signal in (
  'quiet_overnight',     -- Hit 1: overnight range <= 0.6x its 20-day average -> smaller day
  'big_day_smaller',     -- Hit 2: yesterday >= 1.5x its average -> today's range smaller
  'quiet_first_hour',    -- Hit 3: 9:30-10:30 <= 0.7x its average -> below-average day
  'trend_from_open',     -- Hit 4: 10:30 price >= 0.5x an average day from the open -> close on that side
  'open_outside_range',  -- Hit 5: open beyond yesterday's high/low -> close on that side of yesterday's close
  'overnight_took_high', -- Hit 7: overnight above yesterday's high -> 9:30-16:00 trades above it too
  'quiet_day_bigger',    -- Hit 8: yesterday <= 0.7x its average -> today's range bigger
  'other_side_holds',    -- Hit 9: yesterday's high or low taken before 10:45 -> the other holds
  'open_above_pdh',      -- Pick 1: open above yesterday's high -> close above it
  'gap_given_back'       -- Pick 2: gap beyond yesterday's range given back by 10:30 -> close on the gap-fill side
));
