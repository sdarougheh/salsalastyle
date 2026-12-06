-- Retry with backoff: the cron waits longer after each failed attempt instead
-- of burning all attempts within 25 minutes of an outage.
ALTER TABLE email_outbox ADD COLUMN last_attempt_at TEXT;
