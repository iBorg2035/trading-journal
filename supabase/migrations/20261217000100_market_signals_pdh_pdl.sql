-- Market signals, part 3: two setups on yesterday's high and low (PDH / PDL), asked for
-- on 2026-12-17 (supabase/functions/market-signals/setups.ts):
--   other_side_holds: Hit 9, the first of PDH / PDL traded through before 10:45 -> the other holds all day
--   open_above_pdh:   Pick 1 (under the 75% bar, asked for), open above PDH -> close above PDH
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
  'open_above_pdh'       -- Pick 1: open above yesterday's high -> close above it
));
