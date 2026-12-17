#!/usr/bin/env python3
"""Refer-a-friend mail to current students (Saman, 9 Dec 2026).

Writes SQL that (1) gives every chosen person a personal invite code if they
have none yet, and (2) queues one "invite" mail per person in email_outbox.
The Worker's cron sends queued mail through Brevo within ~5 minutes.
A dedupe key per person and campaign means running it twice sends nothing twice.

  python3 scripts/invite_mail.py --season winter-2026 --person 76 > .wrangler/invite.sql   # one test
  python3 scripts/invite_mail.py --season winter-2026 > .wrangler/invite.sql               # everyone
  npx wrangler d1 execute salsalastyle --remote --file=.wrangler/invite.sql

The person list comes from the live D1 (via wrangler), so run it from _backend/.
"""
import argparse, json, secrets, subprocess, sys

CAMPAIGN = "invite-2026-12"
SUBJECT = "Bring a friend to salsa"
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # same shape as ensureInviteCode: [A-Z2-9]{6}

BODY = """Hi {first},

As we mentioned in class: salsa is more fun with friends! So here's a little thank-you for our current students.

Invite a friend who hasn't danced with us before. They get 150 DKK off their first course when they sign up through your personal link:

https://www.salsalastyle.dk/registration?invite={code}

It works for any course: Beginners, Improver, Intermediate 1 or Intermediate 2. It also works for a couple signing up "With a Friend": they get 150 DKK off together, on top of the couple discount.

Once your friend has signed up and paid, you get 150 DKK too. It comes off your next class automatically when you sign up with this email address.

A few details:
  - Your friend has to be new to Salsa LA-Style and sign up through your link.
  - Up to 4 friends per season, so up to 600 DKK off for you.
  - This is just for our current students and their friends, so please share your link personally.

Our New Year 2027 season starts 6 January: Intermediate 1 and 2 on Wednesdays, Beginners and Improver on Thursdays. The schedule is out, and you can sign up now: https://www.salsalastyle.dk/registration

See you on the dance floor!
Saman
"""


def d1(sql):
    out = subprocess.run(
        ["npx", "wrangler", "d1", "execute", "salsalastyle", "--remote", "--json", "--command", sql],
        capture_output=True, text=True, check=True,
    ).stdout
    return json.loads(out)[0]["results"]


def q(s):
    return "'" + str(s).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", required=True)
    ap.add_argument("--person", type=int, action="append", help="only these person_ids (testing)")
    a = ap.parse_args()

    people = d1(
        f"""SELECT DISTINCT r.person_id, i.full_name, e.email
            FROM registration r
            JOIN course c ON c.course_id = r.course_id
            JOIN season s ON s.season_id = c.season_id
            JOIN person_identity i ON i.person_id = r.person_id
            JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
            WHERE r.status = 'registered' AND s.code = {q(a.season)} AND c.kind = 'class'
            ORDER BY r.person_id"""
    )
    if a.person:
        people = [p for p in people if p["person_id"] in a.person]
    if not people:
        sys.exit("nobody matches")
    taken = {r["code"] for r in d1("SELECT code FROM invite_code")}

    print("-- refer-a-friend mail,", CAMPAIGN, "-", len(people), "people", file=sys.stderr)
    for p in people:
        code = None
        while not code or code in taken:
            code = "".join(secrets.choice(ALPHABET) for _ in range(6))
        taken.add(code)
        first = (p["full_name"] or "").split(" ")[0] or p["full_name"]
        # Keeps an existing code; otherwise uses the new one.
        print(f"INSERT OR IGNORE INTO invite_code (person_id, code) VALUES ({p['person_id']}, {q(code)});")
        body = BODY.replace("{first}", first)
        head, tail = body.split("{code}")
        print(
            "INSERT OR IGNORE INTO email_outbox (kind, to_address, subject, body_text, person_id, dedupe_key) "
            f"SELECT 'invite', {q(p['email'])}, {q(SUBJECT)}, {q(head)} || code || {q(tail)}, person_id, "
            f"{q(CAMPAIGN + ':' + str(p['person_id']))} FROM invite_code WHERE person_id = {p['person_id']};"
        )
        print(f"--   {p['person_id']} {first} <{p['email']}>", file=sys.stderr)


if __name__ == "__main__":
    main()
