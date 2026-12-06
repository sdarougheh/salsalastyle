-- Migration 0002: what the live backend needs on top of the archive schema.

-- The class name exactly as the form posted it. Normally it also resolves to a
-- course through course_alias; when it does not (a renamed class, a workshop
-- not yet in seed.sql) the registration is still kept, with course_id NULL,
-- and the admin page lists it as unmatched. Losing a registration is worse
-- than filing one that needs a course assigned by hand.
ALTER TABLE registration ADD COLUMN posted_label TEXT;

-- Mail waiting to be sent, and mail that was. A provider outage must never
-- fail a registration, so the request only queues; the cron sends.
-- `dedupe_key` makes "queue this once" safe to call repeatedly (for example
-- the 1 January payment reminder, which the daily cron re-checks).
CREATE TABLE IF NOT EXISTS email_outbox (
  email_id     INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL,              -- 'confirmation' | 'owner_copy' | 'payment_open'
  to_address   TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body_text    TEXT NOT NULL,
  person_id    INTEGER REFERENCES person(person_id) ON DELETE CASCADE,
  dedupe_key   TEXT UNIQUE,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  sent_at      TEXT
);
CREATE INDEX IF NOT EXISTS ix_email_outbox_unsent ON email_outbox(sent_at);

-- The amount the server computed and what it computed it from, so a price
-- question can be answered later without guessing which rule applied.
CREATE TABLE IF NOT EXISTS price_quote (
  quote_id        INTEGER PRIMARY KEY,
  registration_id INTEGER NOT NULL REFERENCES registration(registration_id) ON DELETE CASCADE,
  amount_dkk      REAL,
  rule            TEXT NOT NULL,           -- e.g. 'single', 'multi-10%', 'pair-20%', 'no-price'
  inputs_json     TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Changes made by hand on the admin page (marking paid, cancelling, ...).
CREATE TABLE IF NOT EXISTS audit_log (
  audit_id     INTEGER PRIMARY KEY,
  at           TEXT NOT NULL DEFAULT (datetime('now')),
  action       TEXT NOT NULL,
  detail_json  TEXT
);

INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '2');
