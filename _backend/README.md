# Registration backend (Cloudflare Worker + D1)

Replaces the Google Sheet + Apps Script. The live database is `_db/schema.sql`
running on Cloudflare D1 (EU); the forms post to this Worker at
`api.salsalastyle.dk`; an admin page on Saman's Mac replaces glancing at the sheet. Payments are still the MobilePay box (phase 1); automatic
MobilePay is phase 2. The plan is `mobilepay-backend-plan.md` in the Dropbox
folder, deliberately outside this public repository.

```
POST /v1/registrations   all four forms (season, beginner, workshop, pair)
GET  /v1/full            forms: which classes are full, places left if 5 or fewer (EVENT_CAPACITY, COURSE_CAPACITY)
                            and which of the full ones take a waiting list. Events (kind 'workshop') do:
                            the form posts `waitlist: [label]`, the sign-up is stored with status
                            'waitlist' and owes nothing. While anyone waits, the event stays full for
                            everyone else. Admin page, "Give spot": makes it a normal sign-up and mails
                            the payment details. Nobody moves up by themselves.
POST /v1/lookup          forms: is this email known? yes/no only (repeat customers)
GET  /health
cron */5                 send queued mail; from PAYMENT_OPENS, queue one
                         "payment is open" reminder per person still owing
                         once an hour, also reads Brevo's log for rejected mail (src/rejections.js): one alert
                         to ALERT_EMAIL, "email rejected" in admin and in scripts/signups.py
```

## The admin page: on this Mac only

```sh
cd _backend && npm run admin   # → http://127.0.0.1:8788
```

Balance per class (leads / follows / either), who has paid, mark paid, change a
role, edit the price / under-30 flag / class, add a sign-up by hand (no mail),
cancel, CSV export. It is **not** on the internet: `wrangler dev` runs it on
this Mac, listening on 127.0.0.1 only, and reaches the real database through the
Cloudflare login on this computer (`npx wrangler login` if it has expired). So
there is no admin password. The public Worker has no admin routes at all.
`admin.wrangler.toml` is only for `wrangler dev`; never deploy it.

Prices are computed here from the `course` table (seeded from `_db/seed.sql`):
30+ price incl. VAT / under-30 price, 10% off each class when two or more are
booked together, 20% off each person's own price for With a Friend. Anything the
page sends as an amount is ignored. A class name that matches no course is still
saved (unpriced, flagged "unmatched" on the admin page) rather than refused.

## Workshop prices

A workshop with a row in `_db/seed.sql` ("priced workshops") is paid like a
class: the amount is computed here, shown on the success page and in the
confirmation mail, and is what the admin page asks for and marks paid. The
differences, on purpose:

- **Pay now.** A sign-up made only of workshops (and/or Beginners) gets "please
  pay now", whatever `PAYMENT_OPENS` says; workshops get no "payment is open"
  reminder. A workshop booked together with a regular class waits for the
  window like the class.
- **No discounts.** A workshop neither counts towards nor gets the two-class
  10%; no With a Friend, invite discount or referral credit either.
- **No ex-VAT cut.** The price in seed.sql is the price charged. Before
  `VAT_FROM` give the price without VAT; from then on the 30+ price incl. VAT.
- **Matching.** The form posts the event `title`; its lowercased form is the
  alias. Any workshop dated today or later matches whatever its season; a past
  one only within `CURRENT_SEASON`. Two upcoming workshops with the same title:
  the earlier one wins, so give each a distinct title.

A workshop without a row still works as before: saved unpriced, flagged
"unmatched", amount set by hand ("Paid…" on the admin page).

**To price the next workshop** (one step, plus applying it): in `_db/seed.sql`
add one line to the "priced workshops" block, copying the existing one —
season, code = the event's file name without `.md`, label = the event's
`title`, level, weekday, start time, 30+ price, under-30 price, date — and one
alias line, the `title` lowercased. Then `npm run seed` and apply it (below).
Keep the price in the event's text the same as in seed.sql.

Applying a seed change to the live database (after `npm run backup`):

```sh
cd _backend
npm run seed
npx wrangler d1 execute salsalastyle --remote --file=.wrangler/seed.d1.sql
```

## Offers ("these students get X% off that course")

A personal link per person, `registration?offer=TOKEN` (the Beginners-only
form takes it too). Who gets it,
which course and how much is data (tables `offer` and `offer_token`,
`migrations/0007_offers.sql`); the code applies any offer the same way. To make
one (re-running is safe; people who signed up since get a link too):

```sh
cd _backend
python3 -I scripts/offer.py --code improver-retake-newyear-2027 \
  --course newyear-2027-beginners --percent 50 --eligible winter-2026-improver --paid-only \
  --label "Improver retake" --headline "..." [--until 2027-01-06] [--mail mail.txt] \
  > .wrangler/offer.sql          # each person's link is printed on stderr
npx wrangler d1 execute salsalastyle --remote --file=.wrangler/offer.sql
```

Rules: the link only works with the holder's own email; once per person
(cancelling the registration frees the link); never with With a Friend or an
invite discount. Prices follow `src/pricing.js`: each class gets ONE
percentage, the biggest that applies (pair 20%, two classes 10%, or the
offer's own percentage on its class), so Improver + Beginners with a 50% offer
is 10% off Improver and 50% off Beginners. `test/pricing.test.mjs` is the price
sheet. Earned referral credit still comes off afterwards.

## Local development

```sh
cd _backend
npm install                    # wrangler; approve the workerd/esbuild install scripts if asked
cat > .dev.vars <<'EOF'        # never committed (see .gitignore)
RECAPTCHA_BYPASS_TOKEN=local-test-token
NOTIFY_EMAIL=owner@example.invalid
EOF
npm run db:local               # local D1: migrations + seed
npm run dev                    # http://localhost:8787
npm run admin:test             # second terminal, once dev is up: admin on :8788, local DB
npm test                       # third terminal: end-to-end tests against both
```

To try the real site forms against it, build the site with
`registration_endpoint: "http://localhost:8787/v1/registrations"` in an extra
Jekyll config and stub `grecaptcha` to return the bypass token.

`_db/seed.sql` cannot run on D1 as it is (D1 refuses its long `UNION ALL`
chains), so `npm run seed` rewrites it into plain upserts
(`scripts/seed_for_d1.py`). Edit `seed.sql` as before; the generated file is
not committed.

## Going live (the cutover)

Needs the domain active on Cloudflare. Steps 1–3 and 5 were done on 6 Dec 2026
(EU database created, both migrations applied, RECAPTCHA_SECRET set, Worker live
on api.salsalastyle.dk with the 5-minute cron). In order:

1. `npx wrangler login`, then
   `npx wrangler d1 create salsalastyle --jurisdiction=eu` and put the printed
   `database_id` into `wrangler.toml`.
2. `npx wrangler d1 migrations apply salsalastyle --remote`
3. Secrets: `npx wrangler secret put RECAPTCHA_SECRET` (the same secret as the
   Apps Script's Script property), and `BREVO_API_KEY` once the sending domain
   is verified. `NOTIFY_EMAIL` is optional and deliberately not set (no copy of
   each sign-up by mail; the admin page has everything).
4. Load the history and the current sheet — `scripts/sqlite_to_d1.py` explains
   the steps (it leaves the verbatim sheet rows and /details invites behind).
   Check `SELECT COUNT(*) FROM person` is 0 right before loading (ids are
   preserved, and the Worker is already public), and compare the per-table
   counts the script prints with D1 afterwards. Do export → load → seed →
   switch (step 6) in one sitting. Then `npm run seed` and
   `npx wrangler d1 execute salsalastyle --remote --file=.wrangler/seed.d1.sql`.
5. `npx wrangler deploy`, add the custom domain `api.salsalastyle.dk` to the
   Worker, check `https://api.salsalastyle.dk/health`.
6. In `_config.yml` set
   `registration_endpoint: "https://api.salsalastyle.dk/v1/registrations"`, push,
   send one real test sign-up, check it with `npm run admin`, delete it there
   (set it to cancelled). **Do not freeze the sheet on day one**: leave the
   Apps Script live for a week, because open tabs and cached pages keep
   posting there; re-enter any sheet row newer than the export by hand.
   Rollback is reverting that one `_config.yml` line.
7. Privacy policy (updated 6 Dec 2026): Cloudflare, Brevo, reCAPTCHA. Google
   Sheets/Apps Script leaves once the sheet is frozen; reCAPTCHA and Analytics stay.

Until the mail key is set, confirmations stay queued (visible on the admin page) and
go out as soon as it is.

## Refer a friend

Insiders only (8 Dec 2026): the invite link (`/registration?invite=CODE`, table
`invite_code`) is NOT in the confirmation mail; current students get it in a
separate mail. A person whose email has never signed up before gets
`REFERRAL_DISCOUNT_DKK` (150) off their first class when they use a code. A
With a Friend pair with a code gets 150 off together, 75 each, if at least one
of the two is new and neither owns the code; the student is owed 150 once. The `referral` row is `pending` until the friend has
paid everything for that season (marked on the admin page), then `owed`.
Owed credit comes off the student's next sign-up automatically, whole 150s
only, oldest first, not in pairs: the row becomes `credited` and the mail says
so. Cancelling that class puts the credit back to `owed` and the price back up.
Paying out by MobilePay ("Paid out") is only for exceptions. At most
`REFERRAL_CAP` (4) friends per student per season. For a 30+ student the credit
lowers their VAT-inclusive price (VAT part shown). Migration 0005 adds
`credited`.

## Backups

D1 keeps 30 days of Time Travel. On top of that, `npm run backup` writes a full
export to `data/d1-backups/` in the Dropbox folder (outside the repository; it
contains personal data). Run it weekly and before every season seed.

## Checklist when a season changes

- `_db/seed.sql`: the season, its courses (with prices) and their aliases —
  the alias is the exact class value the form posts, lowercased.
- `npm run backup` first.
- `wrangler.toml`: `CURRENT_SEASON`, `PAYMENT_OPENS*`, `PAY_BY_TEXT`, and
  `PAIR_COURSES` (With a Friend; empty switches it off). Change `PAYMENT_OPENS`
  in the same deploy as `CURRENT_SEASON`, or the cron mails every unpaid person
  of the new season at once.
- `npm run seed` and apply it (`--remote` once live), then `npx wrangler deploy`.
- Salsa Vida: list the new classes (one listing per class day, on the first day of the
  season), once Saman has approved the text. Steps are in the promote-salsa-event
  skill (`salsa-vida.md`).
