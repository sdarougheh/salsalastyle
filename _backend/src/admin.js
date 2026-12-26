// The admin side: one HTML page plus a small JSON API.
//
// It is NOT part of the public Worker. It runs only on Saman's Mac
// (`npm run admin`, see src/admin_local.js), bound to 127.0.0.1 and talking to
// the real D1 database through the Cloudflare login on that Mac. So there is
// no admin password: anything that can reach it is already on this computer.

import { HttpError, json, clean, cleanMultiline, copenhagenToday, isEmail, isIsoDate } from "./util.js";
import { queueEmail, spotOpenEmail } from "./email.js";
import { upsertPerson, insertRegistration } from "./registrations.js";
// Wrangler bundles .html files as text modules by default.
import ADMIN_PAGE from "./admin_page.html";

export function adminPage() {
  return new Response(ADMIN_PAGE, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

// Defence in depth for a server that only listens on 127.0.0.1:
// - the Host must be localhost, which defeats DNS-rebinding tricks;
// - a write must come from this page itself (same Origin), so another website
//   open in the browser cannot post to it.
function requireLocal(request, url) {
  const host = url.hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new HttpError(403, "Admin is local only");
  if (request.method !== "GET") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "Cross-site request refused");
  }
}

async function audit(db, action, detail) {
  await db.prepare(`INSERT INTO audit_log (action, detail_json) VALUES (?, ?)`).bind(action, JSON.stringify(detail)).run();
}

const REG_SELECT = `
  SELECT r.registration_id, r.registered_at, r.role, r.is_young, r.form, r.status, r.referral,
         r.amount_due_dkk, r.comments, r.posted_label, r.pair_id, r.discount_label,
         pr.external_ref AS pair_ref,
         (SELECT x.event || COALESCE(': ' || x.reason, '') FROM email_rejection x
          WHERE x.email = lower(e.email) AND x.resolved_at IS NULL ORDER BY x.event_at DESC LIMIT 1) AS mail_rejected,
         c.code AS course_code, c.label AS course_label, s.code AS season_code,
         p.pseudonym, i.full_name, i.date_of_birth, e.email,
         COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) AS paid_dkk
  FROM registration r
  JOIN person p ON p.person_id = r.person_id
  LEFT JOIN person_identity i ON i.person_id = r.person_id
  LEFT JOIN person_email e ON e.person_id = r.person_id AND e.is_primary = 1
  LEFT JOIN course c ON c.course_id = r.course_id
  LEFT JOIN season s ON s.season_id = c.season_id
  LEFT JOIN pair pr ON pr.pair_id = r.pair_id`;

async function overview(env, url) {
  const db = env.DB;
  const seasons = (await db.prepare(`SELECT code, label FROM season ORDER BY starts_on DESC`).all()).results;
  // The local admin has no CURRENT_SEASON: default to the newest season.
  const season = url.searchParams.get("season") || env.CURRENT_SEASON || (seasons[0] && seasons[0].code) || "";

  const courses = (
    await db
      .prepare(
        `SELECT c.code, c.label, c.weekday, c.start_time, c.price_regular, c.price_student,
                SUM(r.status NOT IN ('cancelled','waitlist'))                         AS registrations,
                SUM(r.status NOT IN ('cancelled','waitlist') AND r.role = 'lead')     AS leads,
                SUM(r.status NOT IN ('cancelled','waitlist') AND r.role = 'follow')   AS follows,
                SUM(r.status NOT IN ('cancelled','waitlist') AND r.role = 'either')   AS either,
                SUM(r.status NOT IN ('cancelled','waitlist') AND r.role IS NULL)      AS no_role,
                SUM(r.status = 'waitlist')                           AS waitlist
         FROM course c
         JOIN season s ON s.season_id = c.season_id
         LEFT JOIN registration r ON r.course_id = c.course_id
         WHERE s.code = ?
         GROUP BY c.course_id
         ORDER BY CASE c.weekday WHEN 'Monday' THEN 1 WHEN 'Tuesday' THEN 2 WHEN 'Wednesday' THEN 3
                  WHEN 'Thursday' THEN 4 WHEN 'Friday' THEN 5 WHEN 'Saturday' THEN 6 WHEN 'Sunday' THEN 7 ELSE 8 END,
                  c.start_time, c.label`
      )
      .bind(season)
      .all()
  ).results;

  const registrations = (
    await db
      .prepare(`${REG_SELECT} WHERE s.code = ? OR (r.course_id IS NULL AND r.registered_at > datetime('now', '-120 days'))
                ORDER BY r.registered_at DESC`)
      .bind(season)
      .all()
  ).results;

  const outbox = await db
    .prepare(`SELECT SUM(sent_at IS NULL) AS queued, SUM(sent_at IS NOT NULL) AS sent,
                     SUM(sent_at IS NULL AND last_error IS NOT NULL) AS failing FROM email_outbox`)
    .first();
  const recentMail = (
    await db
      .prepare(`SELECT email_id, kind, to_address, subject, created_at, sent_at, attempts, last_error
                FROM email_outbox ORDER BY email_id DESC LIMIT 30`)
      .all()
  ).results;

  const rejectionCheck = await db.prepare(`SELECT checked_at, last_error FROM email_rejection_check WHERE id = 1`).first();

  // Refer a friend: everything for this season, owed first. The VAT part is
  // only relevant when the inviting student pays the 30+ price (25% VAT incl.).
  const referrals = (
    await db
      .prepare(
        `SELECT f.referral_id, f.code, f.status, f.amount_dkk, f.created_at, f.owed_at, f.paid_out_at, f.credited_at, f.note,
                ri.full_name AS referrer_name, re.email AS referrer_email,
                fi.full_name AS friend_name,
                (SELECT r.is_young FROM registration r WHERE r.person_id = f.referrer_person_id
                  ORDER BY r.registered_at DESC LIMIT 1) AS referrer_young
         FROM referral f
         JOIN person_identity ri ON ri.person_id = f.referrer_person_id
         LEFT JOIN person_email re ON re.person_id = f.referrer_person_id AND re.is_primary = 1
         JOIN person_identity fi ON fi.person_id = f.referee_person_id
         WHERE f.season_code = ?
         ORDER BY CASE f.status WHEN 'owed' THEN 0 WHEN 'pending' THEN 1 WHEN 'credited' THEN 2 WHEN 'paid_out' THEN 3 ELSE 4 END, f.created_at`
      )
      .bind(season)
      .all()
  ).results;

  // Invite links: opened vs. led to a sign-up, per student. Empty until
  // migration 0006 is applied, so the admin page keeps working before that.
  let inviteClicks = [];
  try {
    inviteClicks = (
      await db
        .prepare(
          `SELECT k.code, SUM(k.clicks) AS clicks, MIN(k.day) AS first_day, MAX(k.day) AS last_day,
                  i.full_name AS referrer_name,
                  (SELECT COUNT(*) FROM referral f WHERE f.code = k.code) AS signups
           FROM invite_click k
           LEFT JOIN invite_code c ON c.code = k.code
           LEFT JOIN person_identity i ON i.person_id = c.person_id
           GROUP BY k.code ORDER BY clicks DESC`
        )
        .all()
    ).results;
  } catch (e) { inviteClicks = []; }

  return { season, seasons, courses, registrations, outbox, recentMail, rejectionCheck, referrals, inviteClicks, // The local admin cannot see the public Worker's secrets, so it only knows
    // whether mail has ever gone out.
    emailEnabled: env.BREVO_API_KEY !== undefined ? true : recentMail.some((m) => m.sent_at) ? true : false };
}

async function markPaid(env, body) {
  const db = env.DB;
  const ids = (body.registration_ids || []).map(Number).filter(Number.isInteger);
  if (!ids.length) throw new HttpError(400, "No registrations given");
  const method = ["mobilepay", "cash", "bank", "other"].includes(body.method) ? body.method : "mobilepay";

  const placeholders = ids.map(() => "?").join(",");
  const rows = (
    await db
      .prepare(
        `SELECT r.registration_id, r.person_id, r.amount_due_dkk,
                COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) AS paid
         FROM registration r WHERE r.registration_id IN (${placeholders})`
      )
      .bind(...ids)
      .all()
  ).results;
  if (rows.length !== ids.length) throw new HttpError(404, "Unknown registration");

  // Each registration is allocated what it still owes, or an explicit amount
  // when the registration has no price (a workshop, an unmatched class).
  const explicit = body.amount !== undefined && body.amount !== "" ? Number(body.amount) : null;
  const allocations = rows.map((r) => {
    const owed = r.amount_due_dkk !== null ? Math.max(0, Number(r.amount_due_dkk) - Number(r.paid)) : null;
    return { id: r.registration_id, amount: owed !== null ? owed : explicit !== null ? explicit / rows.length : 0 };
  });
  const total = explicit !== null ? explicit : allocations.reduce((s, a) => s + a.amount, 0);

  const payment = await db
    .prepare(`INSERT INTO payment (paid_by_person_id, paid_on, amount_dkk, method, reference, note)
              VALUES (?, ?, ?, ?, ?, ?) RETURNING payment_id`)
    .bind(rows[0].person_id, clean(body.paid_on, 10) || copenhagenToday(), total, method, clean(body.reference, 100) || null, clean(body.note, 300) || null)
    .first();
  await db.batch(
    allocations.map((a) =>
      db.prepare(`INSERT INTO payment_allocation (payment_id, registration_id, amount_dkk) VALUES (?, ?, ?)`).bind(payment.payment_id, a.id, a.amount)
    )
  );
  await audit(db, "mark_paid", { payment_id: payment.payment_id, total, method, allocations });
  await settleReferrals(db, rows.map((r) => r.person_id));
  return { ok: true, payment_id: payment.payment_id, total };
}

// A friend who has now paid everything they owe in that season turns their
// referral from "pending" into "owed": the inviting student gets paid back.
// Classes only: the invite discount is for classes, so an unpaid workshop
// does not hold it up.
async function settleReferrals(db, personIds) {
  for (const pid of [...new Set(personIds)]) {
    await db
      .prepare(
        `UPDATE referral SET status = 'owed', owed_at = datetime('now')
         WHERE referee_person_id = ? AND status = 'pending'
           AND NOT EXISTS (
             SELECT 1 FROM registration r
             JOIN course c ON c.course_id = r.course_id
             JOIN season s ON s.season_id = c.season_id
             WHERE r.person_id = referral.referee_person_id AND s.code = referral.season_code
               AND c.kind = 'class' AND r.status = 'registered' AND r.amount_due_dkk IS NOT NULL
               AND COALESCE((SELECT SUM(a.amount_dkk) FROM payment_allocation a WHERE a.registration_id = r.registration_id), 0) < r.amount_due_dkk)`
      )
      .bind(pid)
      .run();
  }
}

// Referral payouts: mark paid out, reject, or put back to owed/pending.
// "credited" is set only by a sign-up (and undone by cancelling it), never here.
async function setReferral(env, body) {
  const status = clean(body.status);
  if (!["pending", "owed", "paid_out", "rejected"].includes(status)) throw new HttpError(400, "Bad status");
  const id = Number(body.referral_id);
  await env.DB.prepare(
    `UPDATE referral SET status = ?, paid_out_at = CASE WHEN ? = 'paid_out' THEN datetime('now') ELSE NULL END,
            note = COALESCE(?, note) WHERE referral_id = ? AND status <> 'credited'`
  ).bind(status, status, clean(body.note, 300) || null, id).run();
  await audit(env.DB, "set_referral", { referral_id: id, status });
  return { ok: true };
}

async function unmarkPaid(env, body) {
  const db = env.DB;
  const id = Number(body.registration_id);
  const payments = (await db.prepare(`SELECT DISTINCT payment_id FROM payment_allocation WHERE registration_id = ?`).bind(id).all()).results;
  await db.prepare(`DELETE FROM payment_allocation WHERE registration_id = ?`).bind(id).run();
  // A payment left with no allocations is removed; one that still covers
  // other registrations shrinks to what it still covers.
  for (const p of payments) {
    await db.batch([
      db.prepare(`DELETE FROM payment WHERE payment_id = ? AND NOT EXISTS (SELECT 1 FROM payment_allocation WHERE payment_id = ?)`)
        .bind(p.payment_id, p.payment_id),
      db.prepare(`UPDATE payment SET amount_dkk = (SELECT SUM(amount_dkk) FROM payment_allocation WHERE payment_id = ?) WHERE payment_id = ?`)
        .bind(p.payment_id, p.payment_id),
    ]);
  }
  await audit(db, "unmark_paid", { registration_id: id, payments: payments.map((p) => p.payment_id) });
  return { ok: true };
}

async function setStatus(env, body) {
  const status = clean(body.status);
  if (!["registered", "cancelled", "waitlist", "noshow"].includes(status)) throw new HttpError(400, "Bad status");
  const id = Number(body.registration_id);
  await env.DB.prepare(`UPDATE registration SET status = ? WHERE registration_id = ?`).bind(status, id).run();
  if (status === "cancelled") {
    // Credit from invited friends that was used on this class is not lost: it
    // goes back to "owed" for the next sign-up, and the class's price goes back
    // up, so re-opening it later cannot use the same credit twice.
    const back = (await env.DB.prepare(
      `UPDATE referral SET status = 'owed', credited_at = NULL, credited_registration_id = NULL
       WHERE credited_registration_id = ? AND status = 'credited' RETURNING amount_dkk`
    ).bind(id).all()).results;
    const sum = back.reduce((t, r) => t + r.amount_dkk, 0);
    if (sum) await env.DB.prepare(`UPDATE registration SET amount_due_dkk = amount_due_dkk + ? WHERE registration_id = ?`).bind(sum, id).run();
  }
  await audit(env.DB, "set_status", { registration_id: id, status });
  return { ok: true };
}

// Someone on the waiting list gets a place: their sign-up becomes a normal one
// and they are mailed that it is theirs, with the payment details. Whether
// there is room is for us to judge; the answer says how many people that makes.
async function giveSpot(env, body) {
  const db = env.DB;
  const id = Number(body.registration_id);
  if (!env.MOBILEPAY_BOX || !env.MOBILEPAY_URL || !env.SITE_URL) throw new HttpError(500, "MOBILEPAY_BOX, MOBILEPAY_URL and SITE_URL are missing in admin.wrangler.toml");
  // Only from 'waitlist', in one step, so a double click cannot mail twice.
  const reg = await db.prepare(`UPDATE registration SET status = 'registered' WHERE registration_id = ? AND status = 'waitlist'
                                RETURNING person_id, course_id, amount_due_dkk, comments`).bind(id).first();
  if (!reg) throw new HttpError(400, "Not on the waiting list");
  const p = await db.prepare(`SELECT i.full_name, e.email FROM person_identity i
                              LEFT JOIN person_email e ON e.person_id = i.person_id AND e.is_primary = 1 WHERE i.person_id = ?`).bind(reg.person_id).first();
  const c = await db.prepare(`SELECT code, label, kind,
                                     (SELECT COUNT(*) FROM registration WHERE course_id = c.course_id AND status NOT IN ('cancelled','waitlist')) AS people
                              FROM course c WHERE course_id = ?`).bind(reg.course_id).first();
  const mail = spotOpenEmail(env, {
    name: p.full_name, label: c.label, amount: reg.amount_due_dkk,
    eventUrl: c.kind === "workshop" ? `${env.SITE_URL}/events/${c.code}/` : null,
  });
  await queueEmail(db, { kind: "confirmation", to: p.email, subject: mail.subject, body: mail.body, personId: reg.person_id });
  await audit(db, "give_spot", { registration_id: id });
  return { ok: true, people: c.people, mailed: !!p.email };
}

async function courseByCode(db, code) {
  const c = await db.prepare(`SELECT course_id, code, label, price_regular, price_student FROM course WHERE code = ?`).bind(clean(code)).first();
  if (!c) throw new HttpError(400, "Unknown class");
  return c;
}

function amountOrNull(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, "Bad amount");
  return n;
}

// Fix a registration by hand: amount due, under-30 flag, class.
async function editRegistration(env, body) {
  const db = env.DB;
  const id = Number(body.registration_id);
  const before = await db.prepare(`SELECT registration_id, course_id, amount_due_dkk, is_young FROM registration WHERE registration_id = ?`).bind(id).first();
  if (!before) throw new HttpError(404, "Unknown registration");
  const after = { ...before };
  if ("amount" in body) after.amount_due_dkk = amountOrNull(body.amount);
  if ("young" in body) after.is_young = body.young ? 1 : 0;
  if (body.course_code) after.course_id = (await courseByCode(db, body.course_code)).course_id;
  await db.prepare(`UPDATE registration SET amount_due_dkk = ?, is_young = ?, course_id = ? WHERE registration_id = ?`)
    .bind(after.amount_due_dkk, after.is_young, after.course_id, id).run();
  await audit(db, "edit", { registration_id: id, before, after });
  return { ok: true };
}

// Add a sign-up by hand (cash at the door, a message, a friend's friend).
// No confirmation mail is sent.
async function addRegistration(env, body) {
  const db = env.DB;
  const name = clean(body.name, 80);
  const email = clean(body.email, 254).toLowerCase();
  if (!name || !isEmail(email)) throw new HttpError(400, "Name and a valid email are needed");
  const young = !!body.young;
  const dob = clean(body.dob, 10);
  if (young && !isIsoDate(dob)) throw new HttpError(400, "Under 30 needs a date of birth");
  const course = await courseByCode(db, body.course_code);
  const personId = await upsertPerson(db, { name, email, young, dob, street: clean(body.street, 200), postcode: clean(body.postcode, 10), city: clean(body.city, 100) }, { overwrite: true });
  const listPrice = young ? course.price_student : course.price_regular;
  const amount = body.amount !== undefined && body.amount !== "" ? amountOrNull(body.amount) : listPrice ?? null;
  const role = ["lead", "follow", "either"].includes(body.role) ? body.role : null;
  const regId = await insertRegistration(db, {
    personId, courseId: course.course_id, role, young, form: "manual", referral: null, pairId: null,
    discountLabel: null, amount, rule: "manual", inputs: { by: "admin", list_price: listPrice }, comments: cleanMultiline(body.comments) || null,
    postedLabel: course.label,
  });
  await audit(db, "add", { registration_id: regId, person_id: personId, course: course.code, amount });
  return { ok: true, registration_id: regId };
}

// Puts failed or expired mail back in the queue.
async function retryMail(env) {
  const r = await env.DB.prepare(
    `UPDATE email_outbox SET attempts = 0, last_attempt_at = NULL, last_error = NULL, created_at = datetime('now')
     WHERE sent_at IS NULL AND attempts > 0`
  ).run();
  await audit(env.DB, "retry_mail", { count: r.meta.changes });
  return { ok: true, count: r.meta.changes };
}

async function setRole(env, body) {
  const role = ["lead", "follow", "either"].includes(body.role) ? body.role : null;
  const id = Number(body.registration_id);
  await env.DB.prepare(`UPDATE registration SET role = ? WHERE registration_id = ?`).bind(role, id).run();
  await audit(env.DB, "set_role", { registration_id: id, role });
  return { ok: true };
}

function csvCell(v) {
  let s = v === null || v === undefined ? "" : String(v);
  // A cell starting with = + - @ would run as a formula in Excel/Sheets.
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

async function exportCsv(env, url) {
  const newest = await env.DB.prepare(`SELECT code FROM season ORDER BY starts_on DESC LIMIT 1`).first();
  const season = url.searchParams.get("season") || env.CURRENT_SEASON || (newest && newest.code) || "";
  const rows = (await env.DB.prepare(`${REG_SELECT} WHERE s.code = ? ORDER BY c.label, r.registered_at`).bind(season).all()).results;
  const cols = ["registered_at", "full_name", "email", "course_label", "role", "is_young", "status", "amount_due_dkk", "paid_dkk", "pair_ref", "referral", "comments"];
  const text = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");
  return new Response(text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="registrations-${season}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function handleAdminApi(request, env, url) {
  requireLocal(request, url);
  const path = url.pathname.replace(/^\/admin\/api/, "");
  if (request.method === "GET" && path === "/overview") return json(await overview(env, url));
  if (request.method === "GET" && path === "/export.csv") return exportCsv(env, url);
  if (request.method === "GET" && path === "/invite-code") {
    const row = await env.DB.prepare(
      `SELECT c.code FROM invite_code c JOIN person_email e ON e.person_id = c.person_id WHERE e.email = ?`
    ).bind(clean(url.searchParams.get("email"), 254).toLowerCase()).first();
    return json({ code: row ? row.code : null });
  }
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (path === "/mark-paid") return json(await markPaid(env, body));
    if (path === "/unmark-paid") return json(await unmarkPaid(env, body));
    if (path === "/status") return json(await setStatus(env, body));
    if (path === "/give-spot") return json(await giveSpot(env, body));
    if (path === "/role") return json(await setRole(env, body));
    if (path === "/retry-mail") return json(await retryMail(env));
    if (path === "/edit") return json(await editRegistration(env, body));
    if (path === "/add") return json(await addRegistration(env, body));
    if (path === "/referral") return json(await setReferral(env, body));
  }
  throw new HttpError(404, "Not found");
}
