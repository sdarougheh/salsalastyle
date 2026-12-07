// salsalastyle.dk registration backend — Cloudflare Worker + D1.
//
//   POST /v1/registrations     every registration form posts here
//   (the admin page is NOT here: it runs only on Saman's Mac, src/admin_local.js)
//   GET  /v1/calendar/<course>[.ics]  "add to calendar", linked from the confirmation
//   GET  /v1/invite/<CODE>     refer a friend: { valid, firstName } for the form
//   GET  /health               liveness check
//   cron                       send queued mail; queue "payment is open"
//                              reminders once the payment window starts

import { corsHeaders, json, readJson, HttpError, copenhagenToday } from "./util.js";
import { handleRegistration, inviteInfo } from "./registrations.js";
import { handleCalendar } from "./calendar.js";
import { paymentOpenEmail, sendQueued } from "./email.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === "/health") return json({ ok: true }, 200, cors);
      if (url.pathname.startsWith("/v1/calendar/") && request.method === "GET") return await handleCalendar(env, url);
      if (url.pathname.startsWith("/v1/invite/") && request.method === "GET") {
        // Same per-IP limit as sign-ups, so codes can't be guessed in bulk.
        if (env.SIGNUP_LIMITER && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
          const { success } = await env.SIGNUP_LIMITER.limit({ key: "invite:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
          if (!success) throw new HttpError(429, "Too many requests");
        }
        return json(await inviteInfo(env, url.pathname.slice("/v1/invite/".length)), 200, cors);
      }

      if (url.pathname === "/v1/registrations" && request.method === "POST") {
        // Per-IP rate limit (wrangler.toml [[ratelimits]]); not for local tests.
        if (env.SIGNUP_LIMITER && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          const { success } = await env.SIGNUP_LIMITER.limit({ key: ip });
          if (!success) throw new HttpError(429, "Too many sign-ups from this connection. Please wait a minute and try again.");
        }
        const len = Number(request.headers.get("Content-Length") || 0);
        if (len > 20000) throw new HttpError(413, "Request too large");
        const data = await readJson(request);
        return json(await handleRegistration(request, env, data), 200, cors);
      }

      throw new HttpError(404, "Not found");
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err && err.stack ? err.stack : err);
      // Same shape as the Apps Script's errors, which the forms already read.
      return json({ result: "error", error: status === 500 ? "Internal error" : err.message }, status, cors);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};

export async function runCron(env) {
  const queued = await queuePaymentOpenReminders(env);
  const sent = await sendQueued(env);
  return { queued, ...sent };
}

// From PAYMENT_OPENS on (and not before 09:00 Copenhagen time), everyone in
// the current season who registered BEFORE payment opened and still owes
// money gets one "payment is open" email. Later sign-ups already got payment
// instructions in their confirmation. The dedupe key makes this safe to re-run
// every five minutes: each person is queued once per season.
//
// Season change: set PAYMENT_OPENS for the new season together with
// CURRENT_SEASON, or every unpaid person of the new season is mailed at once.
export async function queuePaymentOpenReminders(env, now = new Date()) {
  if (!env.PAYMENT_OPENS || copenhagenToday(now) < env.PAYMENT_OPENS) return 0;
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Copenhagen", hour: "2-digit", hour12: false }));
  if (copenhagenToday(now) === env.PAYMENT_OPENS && hour < 9) return 0;
  const { results } = await env.DB.prepare(
    `SELECT r.person_id, i.full_name, e.email, c.label, r.amount_due_dkk,
            COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) AS paid
     FROM registration r
     JOIN course c ON c.course_id = r.course_id
     JOIN season s ON s.season_id = c.season_id
     JOIN person_identity i ON i.person_id = r.person_id
     JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
     WHERE s.code = ? AND r.status = 'registered' AND r.registered_at < ?
       AND NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.dedupe_key = 'payment_open:' || s.code || ':' || r.person_id)`
  )
    .bind(env.CURRENT_SEASON, env.PAYMENT_OPENS)
    .all();

  const people = new Map();
  for (const r of results) {
    if (r.amount_due_dkk !== null && r.paid >= r.amount_due_dkk) continue;
    const p = people.get(r.person_id) || { name: r.full_name, email: r.email, lines: [], total: 0, unknown: false };
    p.lines.push({ label: r.label, amount: r.amount_due_dkk });
    if (r.amount_due_dkk === null) p.unknown = true;
    else p.total += r.amount_due_dkk - r.paid;
    people.set(r.person_id, p);
  }
  // One batch per 40 people, to stay well inside D1's per-invocation limits.
  const stmts = [];
  for (const [personId, p] of people) {
    const mail = paymentOpenEmail(env, { name: p.name, lines: p.lines, totalDue: p.unknown ? null : p.total });
    stmts.push(
      env.DB.prepare(
        `INSERT INTO email_outbox (kind, to_address, subject, body_text, person_id, dedupe_key)
         VALUES ('payment_open', ?, ?, ?, ?, ?) ON CONFLICT(dedupe_key) DO NOTHING`
      ).bind(p.email, mail.subject, mail.body, personId, `payment_open:${env.CURRENT_SEASON}:${personId}`)
    );
  }
  for (let i = 0; i < stmts.length; i += 40) await env.DB.batch(stmts.slice(i, i + 40));
  return people.size;
}
