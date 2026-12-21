#!/usr/bin/env python3
"""Make an offer: "the students of course(s) X get N% off course Y" (21 Dec 2026).

Writes SQL that creates (or updates) one `offer` row and gives every eligible
person a personal link token (migrations/0007_offers.sql). Who is eligible,
one of:
  --emails FILE   exactly these people: one email address per line (# comments
                  allowed). Keep the file OUTSIDE this public repository.
  --eligible X    everyone with a live (not cancelled) registration on course X;
                  with --paid-only, only if a payment is recorded on it.
Re-running it
is safe: an existing offer is updated, existing tokens are kept, and people who
signed up since get a token too. Prints each person's link on stderr.

  python3 -I scripts/offer.py \\
      --code improver-retake-newyear-2027 --course newyear-2027-beginners \\
      --percent 50 --emails ../../offers/improver-retake-newyear-2027.txt --label "Improver retake" \\
      --headline "As one of this season's Improver students you can take Beginners again at half price." \\
      > .wrangler/offer.sql
  npx wrangler d1 execute salsalastyle --remote --file=.wrangler/offer.sql

Optional --mail FILE queues one mail per person (Brevo sends it within ~5
minutes via the Worker's cron). FILE is the mail text: the first line is the
subject, then a blank line, then the body with {first} and {link}. A dedupe
key per offer and person means no one is mailed twice. Try it on one person
first with --person ID.

--local runs the person lookup against the local dev database instead.
"""
import argparse, json, secrets, subprocess, sys

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # = OFFER_TOKEN in registrations.js: [A-Z2-9]{8}
FORM = "https://www.salsalastyle.dk/registration?offer="  # the full form: the offer class is ticked, others can be added


def q(s):
    return "NULL" if s is None else "'" + str(s).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--code", required=True, help="offer name, e.g. improver-retake-newyear-2027")
    ap.add_argument("--course", required=True, help="course code the discount is on")
    ap.add_argument("--percent", type=int, required=True)
    who = ap.add_mutually_exclusive_group(required=True)
    who.add_argument("--emails", help="file with the eligible people's email addresses, one per line")
    who.add_argument("--eligible", action="append", help="course code whose students qualify (repeatable)")
    ap.add_argument("--label", required=True, help="short name, shown on the admin page and in the confirmation")
    ap.add_argument("--headline", help="sentence shown on the form")
    ap.add_argument("--until", help="last day it can be used, YYYY-MM-DD")
    ap.add_argument("--paid-only", action="store_true",
                    help="only people with a payment recorded on their eligible registration")
    ap.add_argument("--person", type=int, action="append", help="only these person_ids (testing)")
    ap.add_argument("--mail", help="mail text file (subject line, blank line, body with {first} and {link})")
    ap.add_argument("--local", action="store_true", help="read people from the local dev database")
    a = ap.parse_args()
    if not 1 <= a.percent <= 100:
        sys.exit("--percent must be 1..100")

    def d1(sql):
        out = subprocess.run(
            ["npx", "wrangler", "d1", "execute", "salsalastyle", "--local" if a.local else "--remote", "--json", "--command", sql],
            capture_output=True, text=True, check=True,
        ).stdout
        return json.loads(out)[0]["results"]

    if a.emails:
        wanted = []
        for line in open(a.emails, encoding="utf-8"):
            line = line.split("#", 1)[0].strip().lower()
            if line:
                wanted.append(line)
        if not wanted:
            sys.exit("no email addresses in " + a.emails)
        # Any of a person's addresses will do; the link goes to their primary one.
        people = d1(
            f"""SELECT DISTINCT p.person_id, i.full_name, e.email, t.token, lower(x.email) AS listed
                FROM person_email x
                JOIN person p ON p.person_id = x.person_id
                JOIN person_identity i ON i.person_id = p.person_id
                JOIN person_email e ON e.person_id = p.person_id AND e.is_primary = 1
                LEFT JOIN offer o ON o.code = {q(a.code)}
                LEFT JOIN offer_token t ON t.offer_id = o.offer_id AND t.person_id = p.person_id
                WHERE lower(x.email) IN ({", ".join(q(w) for w in wanted)})
                ORDER BY p.person_id"""
        )
        missing = sorted(set(wanted) - {p["listed"] for p in people})
        if missing:
            sys.exit("not found in the database (check the spelling): " + ", ".join(missing))
        seen = set()
        people = [p for p in people if not (p["person_id"] in seen or seen.add(p["person_id"]))]
    else:
        people = by_course(a, d1)
    return make(a, d1, people)


def by_course(a, d1):
    eligible = ", ".join(q(c) for c in a.eligible)
    # Paid = some payment allocated to that registration. Older registrations
    # have no amount due on file, so "paid in full" cannot be checked for them.
    paid = (" AND EXISTS (SELECT 1 FROM payment_allocation pa WHERE pa.registration_id = r.registration_id AND pa.amount_dkk > 0)"
            if a.paid_only else "")
    return d1(
        f"""SELECT DISTINCT r.person_id, i.full_name, e.email, t.token
            FROM registration r
            JOIN course c ON c.course_id = r.course_id
            JOIN person_identity i ON i.person_id = r.person_id
            JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
            LEFT JOIN offer o ON o.code = {q(a.code)}
            LEFT JOIN offer_token t ON t.offer_id = o.offer_id AND t.person_id = r.person_id
            WHERE r.status <> 'cancelled' AND c.code IN ({eligible}){paid}
            ORDER BY r.person_id"""
    )


def make(a, d1, people):
    if a.person:
        people = [p for p in people if p["person_id"] in a.person]
    if not people:
        sys.exit("nobody matches")
    if not d1(f"SELECT 1 FROM course WHERE code = {q(a.course)}"):
        sys.exit(f"no course {a.course}")
    taken = {r["token"] for r in d1("SELECT token FROM offer_token")}

    subject = body = None
    if a.mail:
        text = open(a.mail, encoding="utf-8").read()
        subject, _, body = text.partition("\n")
        subject, body = subject.strip(), body.lstrip("\n")
        if "{link}" not in body:
            sys.exit("the mail body needs {link}")

    print(
        "INSERT INTO offer (code, course_id, percent_off, label, headline, valid_until) "
        f"SELECT {q(a.code)}, course_id, {a.percent}, {q(a.label)}, {q(a.headline)}, {q(a.until)} FROM course WHERE code = {q(a.course)} "
        "ON CONFLICT(code) DO UPDATE SET course_id = excluded.course_id, percent_off = excluded.percent_off, "
        "label = excluded.label, headline = excluded.headline, valid_until = excluded.valid_until;"
    )
    print(f"-- offer {a.code}: {a.percent}% off {a.course} for {len(people)} people", file=sys.stderr)
    for p in people:
        token = p["token"]
        if not token:
            while not token or token in taken:
                token = "".join(secrets.choice(ALPHABET) for _ in range(8))
            taken.add(token)
            # Keeps an existing token for this person; otherwise uses the new one.
            print(
                "INSERT OR IGNORE INTO offer_token (token, offer_id, person_id) "
                f"SELECT {q(token)}, offer_id, {p['person_id']} FROM offer WHERE code = {q(a.code)};"
            )
        first = (p["full_name"] or "").split(" ")[0] or p["full_name"]
        if body is not None:
            head, tail = body.replace("{first}", first).split("{link}", 1)
            print(
                "INSERT OR IGNORE INTO email_outbox (kind, to_address, subject, body_text, person_id, dedupe_key) "
                f"SELECT 'offer', {q(p['email'])}, {q(subject)}, {q(head + FORM)} || t.token || {q(tail)}, t.person_id, "
                f"{q('offer:' + a.code + ':' + str(p['person_id']))} "
                f"FROM offer_token t JOIN offer o ON o.offer_id = t.offer_id WHERE o.code = {q(a.code)} AND t.person_id = {p['person_id']};"
            )
        print(f"--   {p['person_id']:>5} {p['full_name']:<28} {FORM}{token}", file=sys.stderr)


if __name__ == "__main__":
    main()
