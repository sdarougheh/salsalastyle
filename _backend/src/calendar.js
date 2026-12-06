// "Add to calendar" for a class, linked from the confirmation email.
//
//   GET /v1/calendar/<course code>        a small page: Google Calendar / Apple & Outlook
//   GET /v1/calendar/<course code>.ics    the whole run as one weekly repeating event
//
// Built from the course and season rows: first class = the first course
// weekday on or after the season's start, one hour long, `sessions` (or the
// season's n_weeks) times. Breaks (no class that week) go in CLASS_EXDATES in
// wrangler.toml, as YYYY-MM-DD, comma-separated, mirroring exdates in _config.yml.

import { HttpError, escapeHtml } from "./util.js";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LOCATION = "Inflow Studio, Heimdalsgade 35, 2nd floor, 2200 Copenhagen";

const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Copenhagen",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST",
  "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET",
  "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

async function classInfo(db, code) {
  const c = await db
    .prepare(
      `SELECT c.code, c.label, c.weekday, c.start_time, c.starts_on, c.sessions,
              s.starts_on AS season_start, s.n_weeks
       FROM course c JOIN season s ON s.season_id = c.season_id
       WHERE c.code = ? AND c.kind = 'class'`
    )
    .bind(code)
    .first();
  if (!c || !c.weekday || !c.start_time || !(c.starts_on || c.season_start)) throw new HttpError(404, "Unknown class");
  const from = new Date((c.starts_on || c.season_start) + "T12:00:00Z");
  const want = DAYS.indexOf(c.weekday);
  while (from.getUTCDay() !== want) from.setUTCDate(from.getUTCDate() + 1);
  const first = from.toISOString().slice(0, 10);
  const [h, m] = c.start_time.split(":").map(Number);
  const end = `${String((h + 1) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return { ...c, first, end, count: c.sessions || c.n_weeks || 1, title: c.label.replace(/\s+(Winter|Autumn|Spring|Summer|New Year)\s+\d{4}$/, "") };
}

const stamp = (date, time) => date.replace(/-/g, "") + "T" + time.replace(":", "") + "00";

function exdatesFor(env, info) {
  return String(env.CLASS_EXDATES || "")
    .split(",").map((d) => d.trim()).filter(Boolean)
    .filter((d) => DAYS[new Date(d + "T12:00:00Z").getUTCDay()] === info.weekday);
}

function icsText(env, info) {
  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
  const ex = exdatesFor(env, info);
  // A skipped week still counts in COUNT, so add one occurrence per break.
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Salsa LA-Style//Registration//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", ...VTIMEZONE,
    "BEGIN:VEVENT",
    `UID:${info.code}@salsalastyle.dk`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;TZID=Europe/Copenhagen:${stamp(info.first, info.start_time)}`,
    `DTEND;TZID=Europe/Copenhagen:${stamp(info.first, info.end)}`,
    `RRULE:FREQ=WEEKLY;COUNT=${info.count + ex.length}`,
    ...ex.map((d) => `EXDATE;TZID=Europe/Copenhagen:${stamp(d, info.start_time)}`),
    `SUMMARY:${esc(info.title + " — Salsa LA-Style")}`,
    `LOCATION:${esc(LOCATION)}`,
    `URL:${env.SITE_URL || "https://www.salsalastyle.dk"}`,
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}

function googleUrl(env, info) {
  const ex = exdatesFor(env, info);
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: info.title + " — Salsa LA-Style",
    dates: `${stamp(info.first, info.start_time)}/${stamp(info.first, info.end)}`,
    ctz: "Europe/Copenhagen",
    recur: `RRULE:FREQ=WEEKLY;COUNT=${info.count + ex.length}` +
      (ex.length ? `\nEXDATE;TZID=Europe/Copenhagen:${ex.map((d) => stamp(d, info.start_time)).join(",")}` : ""),
    location: LOCATION,
    details: env.SITE_URL || "https://www.salsalastyle.dk",
  });
  return "https://calendar.google.com/calendar/render?" + p.toString();
}

export async function handleCalendar(env, url) {
  const m = /^\/v1\/calendar\/([a-z0-9-]+?)(\.ics)?$/.exec(url.pathname);
  if (!m) throw new HttpError(404, "Not found");
  const info = await classInfo(env.DB, m[1]);
  if (m[2]) {
    return new Response(icsText(env, info), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `inline; filename="${info.code}.ics"`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }
  const when = `${info.weekday}s ${info.start_time}–${info.end}, ${info.count} weeks from ${new Date(info.first + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Add ${escapeHtml(info.title)} to your calendar</title>
<style>body{font:16px/1.5 system-ui,-apple-system,sans-serif;max-width:440px;margin:12vh auto;padding:0 20px;color:#1a1a1a;text-align:center}
h1{font-size:22px;margin:0 0 6px}p{color:#555;margin:0 0 24px}
a.b{display:block;padding:14px;margin:10px 0;border-radius:10px;text-decoration:none;font-weight:600;border:1px solid #ddd;color:#1a1a1a}
a.b.p{background:#1a1a1a;color:#fff;border-color:#1a1a1a}small{color:#888}</style></head><body>
<h1>${escapeHtml(info.title)}</h1>
<p>${escapeHtml(when)}<br>${escapeHtml(LOCATION)}</p>
<a class="b p" href="${escapeHtml(googleUrl(env, info))}">Google Calendar</a>
<a class="b" href="/v1/calendar/${info.code}.ics">Apple Calendar / Outlook</a>
<small>Salsa LA-Style · <a href="${escapeHtml(env.SITE_URL || "https://www.salsalastyle.dk")}">salsalastyle.dk</a></small>
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
