-- Reference data: seasons, courses, and the sheet labels that map onto them.
-- Safe to re-run — every insert is idempotent on a natural key.
--
-- Apply with:  sqlite3 registrations.sqlite < seed.sql

-- --- seasons ---------------------------------------------------------------
-- Dates for summer and autumn come from the site's own copy at the time
-- (git history). Spring 2026 predates that copy; its start is inferred from
-- the early-bird deadline of February 15th, so 2026-02-18 is the first
-- Wednesday after it. Correct it if you remember better:
--   UPDATE season SET starts_on='...', ends_on='...' WHERE code='spring-2026';
INSERT INTO season (code, label, starts_on, ends_on, n_weeks) VALUES
  ('spring-2026', 'Spring 2026', '2026-02-18', '2026-04-15', 9),
  ('summer-2026', 'Summer 2026', '2026-05-04', '2026-06-26', 8),
  ('autumn-2026', 'Autumn 2026', '2026-09-02', '2026-10-28', 8),
  -- Seven Wednesdays from 4 November, with 2 December off: six taught, which
  -- is what n_weeks counts here (autumn is 8 the same way, its ninth Wednesday
  -- being the week 42 holiday).
  ('winter-2026', 'Winter 2026', '2026-11-04', '2026-12-16', 6),
  -- Six weeks, no break: Wednesdays 6 Jan - 10 Feb and Thursdays 7 Jan -
  -- 11 Feb. A course's starts_on is copied from the season, so the Thursday
  -- courses carry 6 Jan here although they start on the 7th.
  ('newyear-2027', 'New Year 2027', '2027-01-06', '2027-02-11', 6),
  -- Added 16 Dec 2026 so pairs can be booked by hand ahead of time (a gift).
  -- Thursdays 18 Feb - 25 Mar, six weeks, no break. Only the Thursday classes
  -- exist so far; the Wednesday (intermediate) ones get added when planned.
  ('spring-2027', 'Spring 2027', '2027-02-18', '2027-03-25', 6)
ON CONFLICT(code) DO UPDATE SET
  label = excluded.label, starts_on = excluded.starts_on,
  ends_on = excluded.ends_on, n_weeks = excluded.n_weeks;

-- --- courses ---------------------------------------------------------------
-- Prices are per person for the whole run (see _data/pricing.yml). The
-- "Two Classes" bundle and the pair discount are properties of the
-- registration, not of the course, so they live in registration.amount_due_dkk.
-- Older seasons carry NULL prices deliberately: the price lists changed and a
-- wrong list price is worse than none. Revenue comes from the payments anyway.
INSERT INTO course (season_id, code, label, kind, level, weekday, start_time, venue, price_regular, price_student, starts_on, sessions)
SELECT s.season_id, v.code, v.label, v.kind, v.level, v.weekday, v.start_time, v.venue, v.price_regular, v.price_student, s.starts_on, s.n_weeks
FROM season s
JOIN (
  SELECT 'spring-2026' AS season_code, 'spring-2026-inter1' AS code, 'Intermediate 1 Spring' AS label, 'class' AS kind, 'inter1' AS level, NULL AS weekday, NULL AS start_time, NULL AS venue, NULL AS price_regular, NULL AS price_student
  UNION ALL SELECT 'spring-2026', 'spring-2026-inter2',          'Intermediate 2 Spring', 'class',    'inter2',   NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'spring-2026', 'spring-2026-improver',        'Improver Spring',       'class',    'improver', NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'spring-2026', 'spring-2026-chacha-basics',   'Basics of Chacha',      'class',    'beginner', NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'spring-2026', 'spring-2026-chacha-improver', 'Chacha improver',       'class',    'improver', NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'spring-2026', 'spring-2026-crash',           'LA-Style Crash Course', 'workshop', 'beginner', NULL, NULL, NULL, NULL, NULL

  UNION ALL SELECT 'summer-2026', 'summer-2026-inter1',   'Intermediate 1 Summer', 'class',    'inter1',   NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'summer-2026', 'summer-2026-inter2',   'Intermediate 2 Summer', 'class',    'inter2',   NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'summer-2026', 'summer-2026-improver', 'Improvers summer',      'class',    'improver', NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'summer-2026', 'summer-2026-crash',    'LA-Style Crash Course', 'workshop', 'beginner', NULL, NULL, NULL, NULL, NULL

  UNION ALL SELECT 'autumn-2026', 'autumn-2026-beginners',   'Beginners Autumn',      'class', 'beginner', 'Wednesday', '19:00', 'Inflow Studio', 800, 680
  UNION ALL SELECT 'autumn-2026', 'autumn-2026-inter1',      'Intermediate 1 Autumn', 'class', 'inter1',   'Wednesday', '20:00', 'Inflow Studio', 800, 680
  UNION ALL SELECT 'autumn-2026', 'autumn-2026-inter2',      'Intermediate 2 Autumn', 'class', 'inter2',   'Wednesday', '21:00', 'Inflow Studio', 800, 680
  UNION ALL SELECT 'autumn-2026', 'autumn-2026-crash',       'LA-Style Salsa Crash Course',        'workshop', 'beginner', NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'autumn-2026', 'autumn-2026-afternoon-2', 'LA-Style Afternoon (two workshops)', 'workshop', 'open',     NULL, NULL, NULL, NULL, NULL
  UNION ALL SELECT 'autumn-2026', 'autumn-2026-afternoon-1', 'LA-Style Afternoon (one workshop)',  'workshop', 'open',     NULL, NULL, NULL, NULL, NULL

  -- Winter runs two classes, no beginners: the 19:00 slot is an improver
  -- class this season. Prices are the six-week ones from _data/pricing.yml.
  UNION ALL SELECT 'winter-2026', 'winter-2026-improver', 'Improver Winter',       'class', 'improver', 'Wednesday', '19:00', 'Inflow Studio', 600, 510
  UNION ALL SELECT 'winter-2026', 'winter-2026-inter1',   'Intermediate 1 Winter', 'class', 'inter1',   'Wednesday', '20:00', 'Inflow Studio', 600, 510
  -- From 2027 the two prices split by age, not student status: price_regular
  -- is the 30+ price incl. 25% VAT, price_student the VAT-free under-30 price.
  UNION ALL SELECT 'newyear-2027', 'newyear-2027-inter1',    'Intermediate 1 New Year 2027', 'class', 'inter1',   'Wednesday', '19:00', 'Inflow Studio', 750, 600
  UNION ALL SELECT 'newyear-2027', 'newyear-2027-inter2',    'Intermediate 2 New Year 2027', 'class', 'inter2',   'Wednesday', '20:00', 'Inflow Studio', 750, 600
  UNION ALL SELECT 'newyear-2027', 'newyear-2027-beginners', 'Beginners New Year 2027',      'class', 'beginner', 'Thursday',  '19:00', 'Inflow Studio', 750, 600
  UNION ALL SELECT 'newyear-2027', 'newyear-2027-improver',  'Improver New Year 2027',       'class', 'improver', 'Thursday',  '20:00', 'Inflow Studio', 750, 600
  UNION ALL SELECT 'spring-2027', 'spring-2027-beginners', 'Beginners Spring 2027',       'class', 'beginner', 'Thursday',  '19:00', 'Inflow Studio', 750, 600
  UNION ALL SELECT 'spring-2027', 'spring-2027-improver',  'Improver Spring 2027',        'class', 'improver', 'Thursday',  '20:00', 'Inflow Studio', 750, 600
) v ON v.season_code = s.code
ON CONFLICT(code) DO UPDATE SET
  season_id = excluded.season_id, label = excluded.label, kind = excluded.kind,
  level = excluded.level, weekday = excluded.weekday, start_time = excluded.start_time,
  venue = excluded.venue, price_regular = excluded.price_regular,
  price_student = excluded.price_student, starts_on = excluded.starts_on,
  sessions = excluded.sessions;

-- --- priced workshops ------------------------------------------------------
-- One row per workshop that takes sign-ups through /registration_workshop.
-- Unlike the block above, every column is given here, because a workshop has
-- its own date (starts_on), not the season's.
--
--   code           the event's file name in _events/ without .md (= its `ref`),
--                  so the confirmation mail can link to /events/<code>/
--   season         the season the admin page lists it under (normally the
--                  one on sale, CURRENT_SEASON in wrangler.toml)
--   price_regular  what a 30+ person pays. From VAT_FROM (1 Jan 2027) this
--                  includes VAT; before it there is no VAT and no ex-VAT
--                  reduction is made for workshops, so put the price charged.
--   price_student  what an under-30 person pays (no VAT). Same number when
--                  there is no separate under-30 price.
--
-- The posted title is matched through the alias further down (the workshop's
-- `title`, lowercased). An upcoming workshop (starts_on today or later) is
-- found whatever the season; a past one only within CURRENT_SEASON.
INSERT INTO course (season_id, code, label, kind, level, weekday, start_time, venue, price_regular, price_student, starts_on, sessions)
SELECT s.season_id, v.code, v.label, 'workshop', v.level, v.weekday, v.start_time, 'Inflow Studio', v.price_regular, v.price_student, v.starts_on, 1
FROM season s
JOIN (
  SELECT 'newyear-2027' AS season_code, 'intro-to-salsa-2026-12-30' AS code, 'Introduction to Salsa' AS label, 'beginner' AS level,
         'Wednesday' AS weekday, '19:00' AS start_time, 50 AS price_regular, 50 AS price_student, '2026-12-30' AS starts_on
  UNION ALL SELECT 'newyear-2027', 'la-style-crash-course-2027-01-03', 'LA-Style Salsa Crash Course', 'improver',
         'Sunday', '14:00', 100, 80, '2027-01-03'
) v ON v.season_code = s.code
ON CONFLICT(code) DO UPDATE SET
  season_id = excluded.season_id, label = excluded.label, kind = excluded.kind,
  level = excluded.level, weekday = excluded.weekday, start_time = excluded.start_time,
  venue = excluded.venue, price_regular = excluded.price_regular,
  price_student = excluded.price_student, starts_on = excluded.starts_on,
  sessions = excluded.sessions;

-- --- aliases ---------------------------------------------------------------
-- Every spelling the "Class" column has ever contained, lowercased and with
-- runs of whitespace collapsed. Note 'la-style crash course' appears twice:
-- the same workshop name ran in both spring and summer, which is exactly why
-- an alias maps to a course rather than being unique on its own. Always pass
-- --season when importing so the right one is picked.
INSERT INTO course_alias (alias, course_id)
SELECT v.alias, c.course_id
FROM course c
JOIN (
  SELECT 'intermediate 1 spring'   AS alias, 'spring-2026-inter1' AS code
  UNION ALL SELECT 'intermediate 2 spring',  'spring-2026-inter2'
  UNION ALL SELECT 'improver spring',        'spring-2026-improver'
  UNION ALL SELECT 'basics of chacha',       'spring-2026-chacha-basics'
  UNION ALL SELECT 'chacha improver',        'spring-2026-chacha-improver'
  UNION ALL SELECT 'la-style crash course',  'spring-2026-crash'

  UNION ALL SELECT 'intermediate 1 summer',  'summer-2026-inter1'
  UNION ALL SELECT 'intermediate 2 summer',  'summer-2026-inter2'
  UNION ALL SELECT 'improvers summer',       'summer-2026-improver'
  UNION ALL SELECT 'la-style crash course',  'summer-2026-crash'

  UNION ALL SELECT 'beginners autumn',                     'autumn-2026-beginners'
  UNION ALL SELECT 'beginners - wednesday 19:00',          'autumn-2026-beginners'
  UNION ALL SELECT 'intermediate 1 autumn',                'autumn-2026-inter1'
  UNION ALL SELECT 'intermediate 1 - wednesday 20:00',     'autumn-2026-inter1'
  UNION ALL SELECT 'intermediate 2 autumn',                'autumn-2026-inter2'
  UNION ALL SELECT 'intermediate 2 - wednesday 21:00',     'autumn-2026-inter2'
  UNION ALL SELECT 'la-style salsa crash course',          'autumn-2026-crash'
  UNION ALL SELECT 'la-style afternoon (two workshops)',   'autumn-2026-afternoon-2'
  UNION ALL SELECT 'la-style afternoon (one workshop)',    'autumn-2026-afternoon-1'

  -- Two spellings each, as for autumn: the value the form posts, and the
  -- label a human might paste in from the page.
  UNION ALL SELECT 'improver winter',                      'winter-2026-improver'
  UNION ALL SELECT 'improver - wednesday 19:00',           'winter-2026-improver'
  UNION ALL SELECT 'intermediate 1 winter',                'winter-2026-inter1'
  UNION ALL SELECT 'intermediate 1 - wednesday 20:00',     'winter-2026-inter1'

  UNION ALL SELECT 'intermediate 1 new year 2027',           'newyear-2027-inter1'
  UNION ALL SELECT 'intermediate 1 - wednesday 19:00',     'newyear-2027-inter1'
  UNION ALL SELECT 'intermediate 2 new year 2027',           'newyear-2027-inter2'
  UNION ALL SELECT 'intermediate 2 - wednesday 20:00',     'newyear-2027-inter2'
  UNION ALL SELECT 'beginners new year 2027',                'newyear-2027-beginners'
  UNION ALL SELECT 'beginners - thursday 19:00',           'newyear-2027-beginners'
  UNION ALL SELECT 'improver new year 2027',                 'newyear-2027-improver'
  UNION ALL SELECT 'improver - thursday 20:00',            'newyear-2027-improver'

  -- Spring 2027: only the hidden gift pair form posts this (PRESALE_COURSES).
  UNION ALL SELECT 'beginners spring 2027',                  'spring-2027-beginners'

  -- Priced workshops: the event's `title` exactly as the workshop form posts
  -- it, lowercased.
  UNION ALL SELECT 'introduction to salsa',                'intro-to-salsa-2026-12-30'
  UNION ALL SELECT 'la-style salsa crash course',          'la-style-crash-course-2027-01-03'
) v ON v.code = c.code
ON CONFLICT(alias, course_id) DO NOTHING;
