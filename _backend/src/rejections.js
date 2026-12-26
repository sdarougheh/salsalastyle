// Rejected mail. "Sent" in email_outbox only means Brevo accepted it; whether
// Gmail & co. took it is known to Brevo alone. Once an hour the cron reads Brevo's
// event log (same API key as sending), keeps the rejections in
// email_rejection and mails Saman once per rejection. The admin page and
// scripts/signups.py show whoever's current address is rejected.

import { queueEmail } from "./email.js";

const EVENTS_URL = "https://api.brevo.com/v3/smtp/statistics/events";
const ALERT_AFTER_MIN = 15; // a mail delivered at the second try needs no alert

// Brevo writes the same event as "hardBounces", "hard_bounce", ... depending
// on where you look, so compare on letters only, without the plural s.
const plain = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "").replace(/s$/, "");
const REJECTED = {
  hardbounce: "rejected: the address does not exist or refuses mail",
  softbounce: "could not be delivered",
  bounce: "could not be delivered",
  blocked: "blocked by Brevo: earlier mail to this address failed",
  invalid: "not a valid address",
  invalidemail: "not a valid address",
  error: "could not be sent",
  spam: "marked as spam by the recipient",
};
export const rejectionText = (event) => REJECTED[plain(event)] || null;

const sqlTime = (d) => d.toISOString().slice(0, 19).replace("T", " ");
function eventTime(date, now) {
  const d = new Date(date);
  return sqlTime(isNaN(d) ? now : d);
}

export async function checkRejections(env, { fetcher = fetch, now = new Date() } = {}) {
  const db = env.DB;
  if (!env.BREVO_API_KEY) return { rejections: 0, skipped: "no BREVO_API_KEY" };
  try {
    // The first run looks back a month, later ones three days.
    const first = !(await db.prepare(`SELECT checked_at FROM email_rejection_check WHERE id = 1 AND checked_at IS NOT NULL`).first());
    const res = await fetcher(`${EVENTS_URL}?limit=2500&sort=desc&days=${first ? 30 : 3}`, {
      headers: { "api-key": env.BREVO_API_KEY, accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const events = ((await res.json()).events || []).filter((e) => e && e.email);

    const alertTo = (env.ALERT_EMAIL || "").toLowerCase();
    let found = 0;
    for (const e of events) {
      const email = String(e.email).toLowerCase();
      if (!rejectionText(e.event) || email === alertTo) continue;
      const r = await db.prepare(
        `INSERT INTO email_rejection (message_id, email, event, reason, subject, event_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`
      ).bind(String(e.messageId || ""), email, String(e.event), e.reason ? String(e.reason).slice(0, 500) : null,
             e.subject ? String(e.subject).slice(0, 200) : null, eventTime(e.date, now)).run();
      found += r.meta.changes;
    }

    // Delivered since: the address works after all. (A spam complaint always
    // follows a delivery, so an earlier delivery resolves nothing.)
    const { results: open } = await db.prepare(`SELECT rejection_id, email, event_at FROM email_rejection WHERE resolved_at IS NULL`).all();
    if (open.length) {
      const delivered = new Map();
      for (const e of events) {
        if (plain(e.event) !== "delivered") continue;
        const email = String(e.email).toLowerCase(), at = eventTime(e.date, now);
        if (!delivered.has(email) || delivered.get(email) < at) delivered.set(email, at);
      }
      for (const o of open) {
        const at = delivered.get(o.email);
        if (at && at > o.event_at) await db.prepare(`UPDATE email_rejection SET resolved_at = ? WHERE rejection_id = ?`).bind(at, o.rejection_id).run();
      }
    }

    await alertOwner(env, now);
    await db.prepare(`DELETE FROM email_rejection WHERE event_at < ?`).bind(sqlTime(new Date(now - 90 * 864e5))).run();
    await db.prepare(`INSERT INTO email_rejection_check (id, checked_at, last_error) VALUES (1, ?, NULL)
                      ON CONFLICT (id) DO UPDATE SET checked_at = excluded.checked_at, last_error = NULL`).bind(sqlTime(now)).run();
    return { rejections: found };
  } catch (err) {
    // Never in the way of sending mail; the failure shows in signups.py and admin.
    const msg = String(err.message || err).slice(0, 500);
    console.error("rejection check failed: " + msg);
    await db.prepare(`INSERT INTO email_rejection_check (id, last_error) VALUES (1, ?)
                      ON CONFLICT (id) DO UPDATE SET last_error = excluded.last_error`).bind(msg).run();
    return { rejections: 0, error: msg };
  }
}

// One mail listing everything new. An address that has been corrected since
// (no longer anyone's current address) is left out.
async function alertOwner(env, now) {
  const db = env.DB;
  if (!env.ALERT_EMAIL) return;
  const { results } = await db.prepare(
    `SELECT x.rejection_id, x.email, x.event, x.reason, x.subject, i.full_name
     FROM email_rejection x
     JOIN person_email e ON lower(e.email) = x.email AND e.is_primary = 1
     LEFT JOIN person_identity i ON i.person_id = e.person_id
     WHERE x.alerted_at IS NULL AND x.resolved_at IS NULL AND x.event_at <= ?
     ORDER BY x.event_at`
  ).bind(sqlTime(new Date(now - ALERT_AFTER_MIN * 60e3))).all();
  if (!results.length) return;
  const names = [...new Set(results.map((r) => r.full_name || r.email))];
  const body = `These people did not get our email:\n\n` +
    results.map((r) => `  • ${r.full_name || "?"} <${r.email}>\n    Email: ${r.subject || "?"}\n    ${rejectionText(r.event)}${r.reason ? `\n    Reason given: ${r.reason}` : ""}`).join("\n\n") +
    `\n\nCheck the address for a typo.\n`;
  await queueEmail(db, { kind: "rejection_alert", to: env.ALERT_EMAIL, subject: `Email rejected: ${names.join(", ")}`.slice(0, 200), body });
  for (const r of results) {
    await db.prepare(`UPDATE email_rejection SET alerted_at = ? WHERE rejection_id = ?`).bind(sqlTime(now), r.rejection_id).run();
  }
}
