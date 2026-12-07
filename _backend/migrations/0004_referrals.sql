-- Refer a friend (decided 7 Dec 2026): a student's personal invite code; a
-- new person who signs up with it gets REFERRAL_DISCOUNT_DKK off, and once
-- they have paid, the student is owed the same amount back.
CREATE TABLE IF NOT EXISTS invite_code (
  person_id   INTEGER PRIMARY KEY REFERENCES person(person_id) ON DELETE CASCADE,
  code        TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral (
  referral_id         INTEGER PRIMARY KEY,
  code                TEXT NOT NULL,
  referrer_person_id  INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  -- A person can be someone's new friend only once, ever.
  referee_person_id   INTEGER NOT NULL UNIQUE REFERENCES person(person_id) ON DELETE CASCADE,
  season_code         TEXT,
  amount_dkk          INTEGER NOT NULL,      -- owed to the referrer once the friend has paid
  -- pending: friend signed up, not paid yet; owed: friend paid, pay the student back;
  -- paid_out: done; rejected: by hand (cancelled, abuse, ...)
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','owed','paid_out','rejected')),
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  owed_at             TEXT,
  paid_out_at         TEXT,
  note                TEXT
);
CREATE INDEX IF NOT EXISTS ix_referral_referrer ON referral(referrer_person_id, season_code);
