// salsalastyle.dk registration backend — Cloudflare Worker + D1.
//
//   POST /v1/registrations     every registration form posts here
//   GET  /admin                the admin page (token asked in the page)
//   *    /admin/api/*          its JSON API (Authorization: Bearer <token>)
//   GET  /health               liveness check
//   cron                       send queued mail; queue "payment is open"
//                              reminders once the payment window starts

import { corsHeaders, json, readJson, HttpError, copenhagenToday } from "./util.js";
import { handleRegistration } from "./registrations.js";
import { adminPage, handleAdminApi } from "./admin.js";
import { queueEmail, paymentOpenEmail, sendQueued } from "./email.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      if (url.pathname === "/health") return json({ ok: true }, 200, cors);

      if (url.pathname === "/v1/registrations" && request.method === "POST") {
        const data = await readJson(request);
        return json(await handleRegistration(request, env, data), 200, cors);
      }

      if (url.pathname === "/admin" || url.pathname === "/admin/") return adminPage();
      if (url.pathname.startsWith("/admin/api/")) return await handleAdminApi(request, env, url);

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

// From PAYMENT_OPENS on, everyone in the current season who still owes money
// gets one "payment is open" email. The dedupe key makes this safe to re-run
// every five minutes: each person is queued once per season.
export async function queuePaymentOpenReminders(env) {
  if (!env.PAYMENT_OPENS || copenhagenToday() < env.PAYMENT_OPENS) return 0;
  const { results } = await env.DB.prepare(
    `SELECT r.person_id, i.full_name, e.email, c.label, r.amount_due_dkk,
            COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) AS paid
     FROM registration r
     JOIN course c ON c.course_id = r.course_id
     JOIN season s ON s.season_id = c.season_id
     JOIN person_identity i ON i.person_id = r.person_id
     JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
     WHERE s.code = ? AND r.status = 'registered'
       AND NOT EXISTS (SELECT 1 FROM email_outbox o WHERE o.dedupe_key = 'payment_open:' || s.code || ':' || r.person_id)`
  )
    .bind(env.CURRENT_SEASON)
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
  for (const [personId, p] of people) {
    const mail = paymentOpenEmail(env, { name: p.name, lines: p.lines, totalDue: p.unknown ? null : p.total });
    await queueEmail(env.DB, {
      kind: "payment_open", to: p.email, subject: mail.subject, body: mail.body, personId,
      dedupeKey: `payment_open:${env.CURRENT_SEASON}:${personId}`,
    });
  }
  return people.size;
}
