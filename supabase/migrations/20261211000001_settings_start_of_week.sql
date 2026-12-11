-- App-wide "Week starts on" setting (0 = Sunday … 6 = Saturday).
-- Nullable: NULL means "not set yet", so a device keeps its own choice until
-- it uploads one, instead of being reset to a server default.
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS start_of_week SMALLINT
  CHECK (start_of_week BETWEEN 0 AND 6);
