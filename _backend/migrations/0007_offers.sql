-- Offers (21 Dec 2026): a percentage off one course for a chosen group of
-- people, reached through a personal link (?offer=TOKEN). Each new deal of the
-- kind "these students get X% off that course" is DATA: one `offer` row plus
-- one `offer_token` per eligible person, made with scripts/offer.py. The code
-- in registrations.js applies any offer the same way and never names one.
--
-- First use: this season's Improver students (winter-2026-improver) retake
-- Beginners New Year 2027 at 50% off their own price.
--
-- Rules, in code (registrations.js, applyOffer): the token must belong to the
-- person signing up (same email), the course must be the offer's course, the
-- offer must not have expired, and each token is used once (a cancelled
-- registration frees it again). An offer replaces the With a Friend and invite
-- discounts (never in a pair, no invite discount in the same sign-up); referral
-- credit the person has earned still comes off afterwards.
CREATE TABLE IF NOT EXISTS offer (
  offer_id      INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,              -- 'improver-retake-newyear-2027'
  course_id     INTEGER NOT NULL REFERENCES course(course_id),
  percent_off   INTEGER NOT NULL CHECK (percent_off BETWEEN 1 AND 100),
  label         TEXT NOT NULL,                     -- discount label on the registration / admin page
  headline      TEXT,                              -- shown on the form, e.g. 'As an Improver student ...'
  valid_until   TEXT,                              -- YYYY-MM-DD inclusive (Copenhagen); NULL = no end
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  note          TEXT
);

CREATE TABLE IF NOT EXISTS offer_token (
  token          TEXT PRIMARY KEY,                 -- 8 x [A-Z2-9]
  offer_id       INTEGER NOT NULL REFERENCES offer(offer_id) ON DELETE CASCADE,
  person_id      INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  -- The registration that used it. Used = this registration is not cancelled.
  used_registration_id INTEGER REFERENCES registration(registration_id) ON DELETE SET NULL,
  used_at        TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (offer_id, person_id)
);
CREATE INDEX IF NOT EXISTS ix_offer_token_person ON offer_token(person_id);
