# Registration backend (Cloudflare Worker + D1)

Replaces the Google Sheet + Apps Script. The live database is `_db/schema.sql`
running on Cloudflare D1 (EU); the forms post to this Worker at
`api.salsalastyle.dk`; an admin page on Saman's Mac replaces glancing at the sheet. Payments are still the MobilePay box (phase 1); automatic
MobilePay is phase 2. The plan is `mobilepay-backend-plan.md` in the Dropbox
folder, deliberately outside this public repository.

```
POST /v1/registrations   all four forms (season, beginner, workshop, pair)
GET  /health
cron */5                 send queued mail; from PAYMENT_OPENS, queue one
                         "payment is open" reminder per person still owing
```

## The admin page: on this Mac only

```sh
cd _backend && npm run admin   # → http://127.0.0.1:8788
```

Balance per class (leads / follows / either), who has paid, mark paid, change a
role, cancel, CSV export. It is **not** on the internet: `wrangler dev` runs it on
this Mac, listening on 127.0.0.1 only, and reaches the real database through the
Cloudflare login on this computer (`npx wrangler login` if it has expired). So
there is no admin password. The public Worker has no admin routes at all.
`admin.wrangler.toml` is only for `wrangler dev`; never deploy it.

Prices are computed here from the `course` table (seeded from `_db/seed.sql`):
30+ price incl. VAT / under-30 price, 10% off each class when two or more are
booked together, 20% off each person's own price for With a Friend. Anything the
page sends as an amount is ignored. A class name that matches no course is still
saved (unpriced, flagged "unmatched" on the admin page) rather than refused.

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
npm test                       # third terminal: 16 end-to-end tests against both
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
   the steps. Load into the freshly migrated database, before anything else
   writes to it (ids are preserved). Then `npm run seed` and
   `npx wrangler d1 execute salsalastyle --remote --file=.wrangler/seed.d1.sql`.
5. `npx wrangler deploy`, add the custom domain `api.salsalastyle.dk` to the
   Worker, check `https://api.salsalastyle.dk/health`.
6. In `_config.yml` set
   `registration_endpoint: "https://api.salsalastyle.dk/v1/registrations"`, push,
   send one real test sign-up, check it with `npm run admin`, delete it there (set it to
   cancelled), and freeze the sheet.
7. Privacy policy: Cloudflare and the mail provider become processors; Google
   (Sheets/Apps Script) leaves once the sheet is frozen.

Until the mail key is set, confirmations stay queued (visible on the admin page) and
go out as soon as it is.

## Checklist when a season changes

- `_db/seed.sql`: the season, its courses (with prices) and their aliases —
  the alias is the exact class value the form posts, lowercased.
- `wrangler.toml`: `CURRENT_SEASON`, `PAYMENT_OPENS*`, `PAY_BY_TEXT`.
- `npm run seed` and apply it (`--remote` once live), then `npx wrangler deploy`.
