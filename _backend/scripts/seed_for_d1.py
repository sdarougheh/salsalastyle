#!/usr/bin/env python3
"""Turn _db/seed.sql into statements D1 accepts.

seed.sql builds courses and aliases with long `SELECT ... UNION ALL ...`
chains, which plain SQLite runs but D1 refuses ("too many terms in compound
SELECT"). So this applies schema + seed to a throwaway in-memory SQLite and
writes the resulting season, course and course_alias rows as one upsert each.
Re-running it, and re-applying its output, is safe.

    python3 scripts/seed_for_d1.py > .wrangler/seed.d1.sql
"""
import pathlib
import sqlite3
import sys

root = pathlib.Path(__file__).resolve().parents[2] / "_db"
db = sqlite3.connect(":memory:")
db.executescript((root / "schema.sql").read_text())
db.executescript((root / "seed.sql").read_text())


def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


out = ["-- Generated from _db/seed.sql by scripts/seed_for_d1.py. Do not edit."]
for code, label, starts, ends, weeks in db.execute(
        "SELECT code, label, starts_on, ends_on, n_weeks FROM season ORDER BY season_id"):
    out.append(
        "INSERT INTO season (code, label, starts_on, ends_on, n_weeks) VALUES (%s) "
        "ON CONFLICT(code) DO UPDATE SET label=excluded.label, starts_on=excluded.starts_on, "
        "ends_on=excluded.ends_on, n_weeks=excluded.n_weeks;"
        % ", ".join(lit(x) for x in (code, label, starts, ends, weeks)))

cols = ["code", "label", "kind", "level", "weekday", "start_time", "venue",
        "price_regular", "price_student", "starts_on", "sessions"]
for row in db.execute(
        "SELECT s.code, %s FROM course c JOIN season s ON s.season_id = c.season_id ORDER BY c.course_id"
        % ", ".join("c." + c for c in cols)):
    season, values = row[0], row[1:]
    out.append(
        "INSERT INTO course (season_id, %s) SELECT season_id, %s FROM season WHERE code = %s "
        "ON CONFLICT(code) DO UPDATE SET %s;"
        % (", ".join(cols), ", ".join(lit(v) for v in values), lit(season),
           ", ".join("%s=excluded.%s" % (c, c) for c in cols if c != "code") + ", season_id=excluded.season_id"))

for alias, code in db.execute(
        "SELECT a.alias, c.code FROM course_alias a JOIN course c ON c.course_id = a.course_id ORDER BY a.alias"):
    out.append(
        "INSERT INTO course_alias (alias, course_id) SELECT %s, course_id FROM course WHERE code = %s "
        "ON CONFLICT(alias, course_id) DO NOTHING;" % (lit(alias), lit(code)))

sys.stdout.write("\n".join(out) + "\n")
