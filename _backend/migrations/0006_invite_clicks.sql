-- Refer a friend: how often each invite link is opened, so Saman can see links
-- that are clicked but do not lead to a sign-up. A count per code per day and
-- nothing about the visitor: no IP, no cookie id, no user agent.
CREATE TABLE IF NOT EXISTS invite_click (
  code    TEXT NOT NULL,
  day     TEXT NOT NULL,             -- YYYY-MM-DD, Copenhagen
  clicks  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, day)
);
