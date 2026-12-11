-- Pay schedule: tracking flags what runs out before the next payday
-- pay_frequency NULL = not configured (tracking only flags what already ran out)
-- monthly: pay_day 1-31 (clamped to month end) · biweekly: 15 and 30 (pay_day unused) · weekly: pay_day 0-6 (0 = Sunday)

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS pay_frequency TEXT CHECK (pay_frequency IN ('monthly', 'biweekly', 'weekly')),
  ADD COLUMN IF NOT EXISTS pay_day SMALLINT CHECK (pay_day BETWEEN 0 AND 31);
