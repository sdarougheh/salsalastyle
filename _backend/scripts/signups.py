#!/usr/bin/env python3
"""Sign-ups per class for the next season, straight from the live database.

  scripts/signups.py                     # next season (the first one that hasn't started)
  scripts/signups.py --season winter-2026
  scripts/signups.py --names             # also list who signed up in each class

Below the table: refer-a-friend statistics for every invite link that has been
opened at least once.

Read-only: it only runs SELECTs through wrangler (you must be logged in to
Cloudflare: `npx wrangler login`). Cancelled sign-ups are left out; waitlist
is counted separately. Names containing TEST are counted apart as tests.
"""
import argparse, datetime, json, os, subprocess, sys

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def d1(sql):
    r = subprocess.run(
        ["npx", "wrangler", "d1", "execute", "salsalastyle", "--remote", "--json", "--command", sql],
        capture_output=True, text=True, cwd=BACKEND,
    )
    if r.returncode != 0:
        sys.exit("wrangler failed (logged in? try `npx wrangler login`):\n" + (r.stderr or r.stdout)[-800:])
    return json.loads(r.stdout)[0]["results"]


def q(s):
    return "'" + str(s).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--season", help="season code, e.g. newyear-2027 (default: next season)")
    ap.add_argument("--names", action="store_true", help="list the people in each class")
    a = ap.parse_args()

    if a.season:
        where = f"code = {q(a.season)}"
    else:
        today = datetime.date.today().isoformat()
        where = f"starts_on > {q(today)} ORDER BY starts_on LIMIT 1"
    seasons = d1(f"SELECT season_id, code, label, starts_on FROM season WHERE {where}")
    if not seasons:
        sys.exit("No such season." if a.season else "No upcoming season in the database.")
    s = seasons[0]

    rows = d1(f"""
        SELECT c.course_id, c.label, c.kind, c.weekday, c.start_time,
               r.status, r.role, r.is_young, r.amount_due_dkk, r.registered_at, r.pair_id,
               i.full_name,
               COALESCE((SELECT SUM(pa.amount_dkk) FROM payment_allocation pa
                         WHERE pa.registration_id = r.registration_id), 0) AS paid
        FROM course c
        LEFT JOIN registration r ON r.course_id = c.course_id AND r.status <> 'cancelled'
        LEFT JOIN person_identity i ON i.person_id = r.person_id
        WHERE c.season_id = {s['season_id']}
        ORDER BY CASE c.weekday WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
                 WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5 WHEN 'Saturday' THEN 6 ELSE 7 END,
                 c.start_time, c.course_id, r.registered_at""")

    courses = {}
    for r in rows:
        courses.setdefault(r["course_id"], {"info": r, "people": []})
        if r["status"]:
            courses[r["course_id"]]["people"].append(r)

    print(f"\n{s['label']}  (starts {s['starts_on']})   as of {datetime.datetime.now():%d %b %Y %H:%M}\n")
    hdr = f"{'Class':<34}{'Total':>6}{'Lead':>6}{'Follow':>7}{'Either':>7}{'<30':>5}{'Paid':>6}{'Wait':>6}{'Test':>6}"
    print(hdr)
    print("-" * len(hdr))
    tot = [0] * 8
    for c in courses.values():
        ppl = c["people"]
        test = [p for p in ppl if "test" in (p["full_name"] or "").lower()]
        real = [p for p in ppl if p not in test]
        reg = [p for p in real if p["status"] == "registered"]
        wait = [p for p in real if p["status"] == "waitlist"]
        n = [
            len(reg),
            sum(p["role"] == "lead" for p in reg),
            sum(p["role"] == "follow" for p in reg),
            sum(p["role"] not in ("lead", "follow") for p in reg),
            sum(bool(p["is_young"]) for p in reg),
            sum(p["amount_due_dkk"] is not None and p["paid"] >= p["amount_due_dkk"] > 0 for p in reg),
            len(wait),
            len(test),
        ]
        tot = [x + y for x, y in zip(tot, n)]
        i = c["info"]
        when = f"{(i['weekday'] or '')[:3]} {i['start_time'] or ''}".strip()
        label = i["label"].replace(" " + s["label"], "").strip()
        name = label + (f" ({when})" if when else "")
        print(f"{name[:33]:<34}{n[0]:>6}{n[1]:>6}{n[2]:>7}{n[3]:>7}{n[4]:>5}{n[5]:>6}{n[6]:>6}{n[7]:>6}")
    print("-" * len(hdr))
    print(f"{'All classes':<34}{tot[0]:>6}{tot[1]:>6}{tot[2]:>7}{tot[3]:>7}{tot[4]:>5}{tot[5]:>6}{tot[6]:>6}{tot[7]:>6}")
    print("\nTotal counts sign-ups, so someone in two classes counts twice. Paid = paid in full.")

    if a.names:
        for c in courses.values():
            print(f"\n{c['info']['label']}")
            if not c["people"]:
                print("  (nobody yet)")
            for p in c["people"]:
                flags = [p["role"] or "-"]
                if p["is_young"]:
                    flags.append("<30")
                if p["pair_id"]:
                    flags.append("pair")
                if p["status"] != "registered":
                    flags.append(p["status"])
                due = p["amount_due_dkk"]
                money = "" if due is None or p["status"] == "waitlist" else (f"paid {p['paid']:.0f}/{due:.0f}" if p["paid"] else f"owes {due:.0f}")
                print(f"  {p['registered_at'][:10]}  {p['full_name']:<30} {', '.join(flags):<22} {money}")
    rejections()
    referrals()
    print()


def rejections():
    """People whose current address rejected our mail (src/rejections.js)."""
    check = d1("SELECT checked_at, last_error FROM email_rejection_check WHERE id = 1")
    rows = d1("""
        SELECT i.full_name, x.email, x.subject, x.event, x.reason, x.event_at
        FROM email_rejection x
        JOIN person_email e ON lower(e.email) = x.email AND e.is_primary = 1
        LEFT JOIN person_identity i ON i.person_id = e.person_id
        WHERE x.resolved_at IS NULL ORDER BY x.event_at DESC""")
    c = check[0] if check else {"checked_at": None, "last_error": None}
    print(f"\nRejected emails: {len(rows) or 'none'}  (Brevo last checked {c['checked_at'] or 'never'} UTC)")
    if c["last_error"]:
        print(f"  WARNING, the check is failing: {c['last_error']}")
    for r in rows:
        print(f"  {r['event_at'][:16]}  {r['full_name'] or '?'} <{r['email']}>  {r['event']}: {r['reason'] or '-'}  ({r['subject']})")


def referrals():
    """Refer a friend: every invite code whose link has been opened at least once."""
    rows = d1("""
        SELECT k.code, i.full_name, SUM(k.clicks) AS clicks, MIN(k.day) AS first_day, MAX(k.day) AS last_day,
               (SELECT COUNT(*) FROM referral r WHERE r.code = k.code AND r.status <> 'rejected') AS signups,
               (SELECT COUNT(*) FROM referral r WHERE r.code = k.code
                  AND r.status IN ('owed','credited','paid_out')) AS paid
        FROM invite_click k
        LEFT JOIN invite_code c ON c.code = k.code
        LEFT JOIN person_identity i ON i.person_id = c.person_id
        GROUP BY k.code HAVING SUM(k.clicks) > 0
        ORDER BY clicks DESC, k.code""")
    tot = d1("""SELECT (SELECT COUNT(*) FROM invite_code) AS codes,
                       (SELECT COUNT(*) FROM referral WHERE status <> 'rejected') AS signups""")[0]
    print(f"\nRefer a friend: {len(rows)} of {tot['codes']} invite links opened, "
          f"{tot['signups']} friend sign-up(s) in total\n")
    if not rows:
        return
    hdr = f"{'Student':<28}{'Code':<9}{'Opens':>6}{'Sign-ups':>10}{'Paid':>6}   {'First':<11}{'Last':<10}"
    print(hdr)
    print("-" * len(hdr))
    for r in rows:
        print(f"{(r['full_name'] or '(unknown code)')[:27]:<28}{r['code']:<9}{r['clicks']:>6}"
              f"{r['signups']:>10}{r['paid']:>6}   {r['first_day']:<11}{r['last_day']:<10}")
    print("\nOpens = times the link was loaded (not people). Paid = friends who have paid.")


if __name__ == "__main__":
    main()
