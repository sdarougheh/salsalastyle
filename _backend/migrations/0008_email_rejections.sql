-- Mail that Brevo accepted but the recipient's provider rejected (or that Brevo
-- itself blocked). The cron reads Brevo's event log every 5 minutes, see
-- src/rejections.js. `resolved_at` is set when a later mail to the same address
-- is delivered. Rows are deleted after 90 days, like the text of sent mail.
CREATE TABLE IF NOT EXISTS email_rejection (
  rejection_id INTEGER PRIMARY KEY,
  message_id   TEXT NOT NULL,
  email        TEXT NOT NULL,             -- lower case, as sent to
  event        TEXT NOT NULL,             -- Brevo's word: 'softBounces', 'blocked', ...
  reason       TEXT,
  subject      TEXT,
  event_at     TEXT NOT NULL,             -- UTC, YYYY-MM-DD HH:MM:SS
  resolved_at  TEXT,
  alerted_at   TEXT,                      -- when Saman was mailed about it
  UNIQUE (message_id, email, event)
);
CREATE INDEX IF NOT EXISTS ix_email_rejection_email ON email_rejection(email);

-- One row: when Brevo's log was last read, so "no rejections" can be told
-- apart from "the check is not working".
CREATE TABLE IF NOT EXISTS email_rejection_check (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  checked_at TEXT,                        -- last successful check, UTC
  last_error TEXT
);
