// salsalastyle.dk registration backend — Cloudflare Worker + D1.
//
//   POST /v1/registrations     every registration form posts here
//   (the admin page is NOT here: it runs only on Saman's Mac, src/admin_local.js)
//   GET  /v1/calendar/<course>[.ics]  "add to calendar", linked from the confirmation
//   GET  /v1/invite/<CODE>     refer a friend: { valid, firstName } for the form
//   GET  /v1/offer/<TOKEN>     personal offer link: { valid, firstName, percent, course } for the form
//   GET  /v1/full              which classes/workshops are fully booked, for the forms
//   POST /v1/lookup            is this email known? { known, askDetails } for the forms
//   GET  /health               liveness check
//   cron                       send queued mail; read rejections back from Brevo; queue "payment is open"
//                              reminders once the payment window starts

import { corsHeaders, json, readJson, HttpError, copenhagenToday } from "./util.js";
import { fullCourses, handleRegistration, inviteInfo, lookupEmail, offerInfo } from "./registrations.js";
import { handleCalendar } from "./calendar.js";
import { checkRejections } from "./rejections.js";
import { groupPaymentReminders, paymentOpenEmail, sendQueued } from "./email.js";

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
        return json(await inviteInfo(env, url.pathname.slice("/v1/invite/".length), { click: url.searchParams.get("click") === "1" }), 200, cors);
      }

      if (url.pathname === "/v1/full" && request.method === "GET") {
        return json(await fullCourses(env), 200, { ...cors, "Cache-Control": "no-store" });
      }

      if (url.pathname.startsWith("/v1/offer/") && request.method === "GET") {
        if (env.SIGNUP_LIMITER && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
          const { success } = await env.SIGNUP_LIMITER.limit({ key: "offer:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
          if (!success) throw new HttpError(429, "Too many requests");
        }
        return json(await offerInfo(env, url.pathname.slice("/v1/offer/".length)), 200, cors);
      }

      if (url.pathname === "/v1/lookup" && request.method === "POST") {
        // Its own, wider limit: a whole class on one Wi-Fi may be signing up.
        // Over it, the form simply asks for everything.
        if (env.LOOKUP_LIMITER && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
          const { success } = await env.LOOKUP_LIMITER.limit({ key: "lookup:" + (request.headers.get("CF-Connecting-IP") || "unknown") });
          if (!success) throw new HttpError(429, "Too many requests");
        }
        return json(await lookupEmail(request, env, await readJson(request)), 200, { ...cors, "Cache-Control": "no-store" });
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
      return json({ result: "error", error: status === 500 ? "Internal error" : err.message, ...(status === 500 ? {} : err.extra) }, status, cors);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env, new Date(event.scheduledTime)));
  },
};

export async function runCron(env, now = new Date()) {
  const queued = await queuePaymentOpenReminders(env);
  const sent = await sendQueued(env);
  // Rejected mail: once an hour is enough (Saman, 26 Dec 2026).
  const checked = now.getUTCMinutes() < 5 ? await checkRejections(env) : {};
  return { queued, ...sent, ...checked };
}

// From PAYMENT_OPENS on (and not before 09:00 Copenhagen time), everyone in
// the current season who registered BEFORE payment opened and still owes
// money gets one "payment is open" email. Later sign-ups already got payment
// instructions in their confirmation. Classes only: a workshop is paid at
// sign-up (its confirmation says so), and by the time the window opens it may
// already be over. The dedupe key makes this safe to re-run
// every five minutes: each person is queued once per season.
//
// Season change: set PAYMENT_OPENS for the new season together with
// CURRENT_SEASON, or every unpaid person of the new season is mailed at once.
export async function queuePaymentOpenReminders(env, now = new Date()) {
  if (!env.PAYMENT_OPENS || copenhagenToday(now) < env.PAYMENT_OPENS) return 0;
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Europe/Copenhagen", hour: "2-digit", hour12: false }));
  if (copenhagenToday(now) === env.PAYMENT_OPENS && hour < 9) return 0;
  const { results } = await env.DB.prepare(
    `SELECT r.person_id, i.full_name, e.email, c.label, r.amount_due_dkk, r.pair_id, r.comments,
            COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) AS paid
     FROM registration r
     JOIN course c ON c.course_id = r.course_id
     JOIN season s ON s.season_id = c.season_id
     JOIN person_identity i ON i.person_id = r.person_id
     JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
     WHERE s.code = ? AND c.kind = 'class' AND r.status = 'registered' AND r.registered_at < ?
       AND NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.dedupe_key = 'payment_open:' || s.code || ':' || r.person_id)`
  )
    .bind(env.CURRENT_SEASON, env.PAYMENT_OPENS)
    .all();

  // A surprise-gift receiver is never mailed; the giver is asked for both.
  const people = groupPaymentReminders(results);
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
