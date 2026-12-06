// POST /v1/registrations — every registration form on the site posts here.
//
// The payload shapes are the ones the forms already send to the Apps Script,
// so switching a form over is a change of URL and nothing else:
//
//   single person (season / beginner / workshop forms)
//     { form?, name, email, young: "Yes"|"No", classes: [label, ...],
//       roles?: { label: "Lead"|"Follow"|"Either" }, role?, comments, referral,
//       dob?, street?, postcode?, city?, recaptchaToken }
//
//   With a Friend
//     { type: "pair", classes: [label], people: [ {name, email, young, dob,
//       street, postcode, city, role}, {...} ], comments, referral, recaptchaToken }
//
// Any `amount` the page sends is ignored: prices are computed here.

import {
  HttpError, clean, cleanMultiline, normAlias, isEmail, isIsoDate,
  copenhagenToday, nowIso, randomRef,
} from "./util.js";
import { priceSignup } from "./pricing.js";
import { queueEmail, confirmationEmail, ownerCopyEmail } from "./email.js";

const ROLE = { lead: "lead", leader: "lead", follow: "follow", follower: "follow", either: "either", "either role": "either" };
const FORMS = ["season", "beginner", "friend", "workshop", "dropin", "manual"];

function normRole(v) {
  return ROLE[clean(v).toLowerCase()] || null;
}

function isYoung(v) {
  return v === true || /^(yes|ja|true|1)$/i.test(clean(v));
}

export async function verifyRecaptcha(env, token) {
  // Local development only: .dev.vars can set a bypass token, because
  // reCAPTCHA keys are domain-locked. Never set this as a production secret.
  if (env.RECAPTCHA_BYPASS_TOKEN && token === env.RECAPTCHA_BYPASS_TOKEN) return true;
  if (!env.RECAPTCHA_SECRET) throw new HttpError(500, "Server misconfigured: RECAPTCHA_SECRET is not set");
  if (!token) return false;
  const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.RECAPTCHA_SECRET, response: token }),
  });
  const out = await res.json();
  return !!out.success && Number(out.score) >= Number(env.RECAPTCHA_MIN_SCORE || 0.3);
}

async function resolveCourse(db, env, label) {
  return db
    .prepare(
      `SELECT c.course_id, c.code, c.label, c.kind, c.price_regular, c.price_student, s.code AS season_code
       FROM course_alias a
       JOIN course c ON c.course_id = a.course_id
       LEFT JOIN season s ON s.season_id = c.season_id
       WHERE a.alias = ?
       ORDER BY (s.code = ?) DESC, s.starts_on DESC
       LIMIT 1`
    )
    .bind(normAlias(label), env.CURRENT_SEASON || "")
    .first();
}

// Finds a person by email, or creates one. Stores the under-30 details when
// given. Returns person_id.
async function upsertPerson(db, p) {
  const today = copenhagenToday();
  let row = await db.prepare(`SELECT person_id FROM person_email WHERE email = ?`).bind(p.email).first();
  let personId = row ? row.person_id : null;

  if (!personId) {
    const created = await db
      .prepare(`INSERT INTO person (pseudonym, first_seen_on) VALUES (?, ?) RETURNING person_id`)
      .bind("pending-" + crypto.randomUUID(), today)
      .first();
    personId = created.person_id;
    await db.batch([
      db.prepare(`UPDATE person SET pseudonym = ? WHERE person_id = ?`).bind("SLS-" + String(personId).padStart(4, "0"), personId),
      db.prepare(`INSERT INTO person_identity (person_id, full_name) VALUES (?, ?)`).bind(personId, p.name),
      db.prepare(`INSERT INTO person_email (person_id, email, is_primary, first_seen_on) VALUES (?, ?, 1, ?)`).bind(personId, p.email, today),
    ]);
  } else {
    await db.prepare(`UPDATE person SET updated_at = datetime('now') WHERE person_id = ?`).bind(personId).run();
  }

  // Under-30 documentation (SKAT wants name, address and date of birth).
  if (p.young && isIsoDate(p.dob)) {
    await db.batch([
      db.prepare(`UPDATE person_identity SET date_of_birth = ?, street = COALESCE(NULLIF(?, ''), street) WHERE person_id = ?`)
        .bind(p.dob, p.street, personId),
      db.prepare(
        `UPDATE person SET birth_year = ?, postcode = COALESCE(NULLIF(?, ''), postcode), city = COALESCE(NULLIF(?, ''), city),
                country = COALESCE(country, 'DK'), address_recorded_on = ?, updated_at = datetime('now')
         WHERE person_id = ?`
      ).bind(Number(p.dob.slice(0, 4)), p.postcode, p.city, today, personId),
    ]);
  }
  return personId;
}

// An identical live registration (same person, same course, not cancelled)
// is not inserted twice: a double click or a second submit returns success
// without a duplicate row.
async function existingRegistration(db, personId, courseId, postedLabel) {
  if (courseId) {
    return db
      .prepare(`SELECT registration_id, amount_due_dkk FROM registration
                WHERE person_id = ? AND course_id = ? AND status <> 'cancelled' LIMIT 1`)
      .bind(personId, courseId)
      .first();
  }
  return db
    .prepare(`SELECT registration_id, amount_due_dkk FROM registration
              WHERE person_id = ? AND course_id IS NULL AND posted_label = ? AND status <> 'cancelled'
                AND registered_at > datetime('now', '-1 day') LIMIT 1`)
    .bind(personId, postedLabel)
    .first();
}

async function insertRegistration(db, r) {
  const row = await db
    .prepare(
      `INSERT INTO registration (person_id, course_id, registered_at, role, is_young, form, referral,
                                 pair_id, discount_label, amount_due_dkk, status, comments, dedupe_key, posted_label)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'registered', ?, ?, ?)
       RETURNING registration_id`
    )
    .bind(
      r.personId, r.courseId, nowIso(), r.role, r.young ? 1 : 0, r.form, r.referral || null,
      r.pairId || null, r.discountLabel || null, r.amount, r.comments || null,
      "web:" + crypto.randomUUID(), r.postedLabel
    )
    .first();
  await db
    .prepare(`INSERT INTO price_quote (registration_id, amount_dkk, rule, inputs_json) VALUES (?, ?, ?, ?)`)
    .bind(row.registration_id, r.amount, r.rule, JSON.stringify(r.inputs))
    .run();
  return row.registration_id;
}

function readPerson(raw) {
  const p = {
    name: clean(raw.name, 200),
    email: clean(raw.email, 254).toLowerCase(),
    young: isYoung(raw.young),
    dob: clean(raw.dob, 10),
    street: clean(raw.street, 200),
    postcode: clean(raw.postcode, 10),
    city: clean(raw.city, 100),
  };
  if (!p.name) throw new HttpError(400, "Name is required");
  if (!isEmail(p.email)) throw new HttpError(400, "A valid email address is required");
  return p;
}

export async function handleRegistration(request, env, data) {
  if (!(await verifyRecaptcha(env, data.recaptchaToken))) throw new HttpError(403, "Spam detected");

  const db = env.DB;
  const isPair = data.type === "pair";
  const labels = (Array.isArray(data.classes) ? data.classes : []).map((c) => clean(c, 200)).filter(Boolean);
  if (labels.length === 0) throw new HttpError(400, "Please select at least one class");
  if (labels.length > 10) throw new HttpError(400, "Too many classes");

  const comments = cleanMultiline(data.comments);
  const referral = clean(data.referral, 100);
  const form = isPair ? "friend" : FORMS.includes(data.form) ? data.form : "season";

  const people = isPair ? (data.people || []).map(readPerson) : [readPerson(data)];
  if (isPair) {
    if (people.length !== 2) throw new HttpError(400, "A pair registration needs exactly two people");
    if (people[0].email === people[1].email) throw new HttpError(400, "Please give each person their own email address");
  }

  const courses = [];
  for (const label of labels) courses.push(await resolveCourse(db, env, label));

  let pairId = null;
  let pairRef = null;
  if (isPair) {
    pairRef = randomRef("P-");
    const row = await db
      .prepare(`INSERT INTO pair (external_ref, discount_label, created_at) VALUES (?, ?, ?) RETURNING pair_id`)
      .bind(pairRef, `${env.PAIR_DISCOUNT_PCT || 20}%`, nowIso())
      .first();
    pairId = row.pair_id;
  }

  const ownerLines = [];
  let grandTotal = 0;
  let anyUnpriced = false;

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const rawPerson = isPair ? data.people[i] : data;
    const personId = await upsertPerson(db, p);
    const prices = priceSignup(courses.map((course) => ({ course, young: p.young })), env, { pair: isPair });

    const lines = [];
    let total = 0;
    for (let k = 0; k < labels.length; k++) {
      const label = labels[k];
      const course = courses[k];
      const role = normRole((data.roles && data.roles[label]) || rawPerson.role || (isPair ? "" : data.role));
      const price = prices[k];

      const existing = await existingRegistration(db, personId, course ? course.course_id : null, label);
      const amount = existing ? existing.amount_due_dkk : price.amount;
      if (!existing) {
        await insertRegistration(db, {
          personId, courseId: course ? course.course_id : null, role, young: p.young, form, referral,
          pairId, discountLabel: isPair ? `${env.PAIR_DISCOUNT_PCT || 20}%` : price.rule.startsWith("multi") ? price.rule.slice(6) : null,
          amount, rule: price.rule, inputs: price.inputs, comments, postedLabel: label,
        });
      }
      if (amount === null || amount === undefined) anyUnpriced = true;
      else total += Number(amount);
      const display = course ? course.label : label;
      lines.push({ label: display, role, amount: amount ?? null });
      ownerLines.push({ person: p.name, label: display + (course ? "" : " (UNMATCHED)"), role, amount: amount ?? null });
    }
    grandTotal += total;

    const mail = confirmationEmail(env, {
      name: p.name,
      lines,
      totalDue: lines.some((l) => l.amount === null) ? null : total,
      pairRef,
      partnerName: isPair ? people[1 - i].name : null,
    });
    await queueEmail(db, { kind: "confirmation", to: p.email, subject: mail.subject, body: mail.body, personId });
  }

  if (isPair) {
    await db.prepare(`UPDATE pair SET total_amount_dkk = ? WHERE pair_id = ?`).bind(anyUnpriced ? null : grandTotal, pairId).run();
  }

  if (env.NOTIFY_EMAIL) {
    const copy = ownerCopyEmail({
      form, people, lines: ownerLines, totalDue: anyUnpriced ? null : grandTotal, comments, referral,
    });
    await queueEmail(db, { kind: "owner_copy", to: env.NOTIFY_EMAIL, subject: copy.subject, body: copy.body });
  }

  return { result: "success", pairId: pairRef, amount: anyUnpriced ? null : grandTotal };
}
