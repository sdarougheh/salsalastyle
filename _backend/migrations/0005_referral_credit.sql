-- Refer a friend, 8 Dec 2026: what a student is owed is taken off their next
-- sign-up automatically (status 'credited'); paying it out stays for exceptions.
-- SQLite cannot change a CHECK constraint in place, so the table is rebuilt.
-- Nothing references referral, so dropping it is safe.
CREATE TABLE referral_new (
  referral_id         INTEGER PRIMARY KEY,
  code                TEXT NOT NULL,
  referrer_person_id  INTEGER NOT NULL REFERENCES person(person_id) ON DELETE CASCADE,
  -- A person can be someone's new friend only once, ever.
  referee_person_id   INTEGER NOT NULL UNIQUE REFERENCES person(person_id) ON DELETE CASCADE,
  season_code         TEXT,
  amount_dkk          INTEGER NOT NULL,
  -- pending: friend signed up, not paid yet; owed: friend paid, the student has
  -- this to come; credited: taken off the student's next sign-up
  -- (credited_registration_id); paid_out: paid back by hand (exceptions);
  -- rejected: by hand (cancelled, abuse, ...)
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','owed','credited','paid_out','rejected')),
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  owed_at             TEXT,
  paid_out_at         TEXT,
  credited_at         TEXT,
  credited_registration_id INTEGER REFERENCES registration(registration_id) ON DELETE SET NULL,
  note                TEXT
);
INSERT INTO referral_new (referral_id, code, referrer_person_id, referee_person_id, season_code, amount_dkk,
                          status, created_at, owed_at, paid_out_at, note)
  SELECT referral_id, code, referrer_person_id, referee_person_id, season_code, amount_dkk,
         status, created_at, owed_at, paid_out_at, note
  FROM referral;
DROP TABLE referral;
ALTER TABLE referral_new RENAME TO referral;
CREATE INDEX IF NOT EXISTS ix_referral_referrer ON referral(referrer_person_id, season_code);
CREATE INDEX IF NOT EXISTS ix_referral_owed ON referral(referrer_person_id, status);
