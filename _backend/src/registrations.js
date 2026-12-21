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
import { GIFT_GIVER_MARK, GIFT_RECEIVER_MARK, queueEmail, confirmationEmail, ownerCopyEmail } from "./email.js";

const ROLE = { lead: "lead", leader: "lead", follow: "follow", follower: "follow", either: "either", "either role": "either" };
// "a, b,c" -> ["a", "b", "c"]: the comma-separated lists in wrangler.toml.
const csvList = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
const FORMS = ["season", "beginner", "friend", "workshop", "dropin", "manual"];

function normRole(v) {
  const k = clean(v).toLowerCase();
  return Object.hasOwn(ROLE, k) ? ROLE[k] : null;
}

// Age in whole years on `onDate` (both YYYY-MM-DD).
function ageOn(dob, onDate) {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = onDate.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

function isYoung(v) {
  return v === true || /^(yes|ja|true|1)$/i.test(clean(v));
}

const RECAPTCHA_HOSTS = ["salsalastyle.dk", "www.salsalastyle.dk", "localhost", "127.0.0.1"];

export async function verifyRecaptcha(env, token, request) {
  // Local development only: .dev.vars can set a bypass token, because
  // reCAPTCHA keys are domain-locked. It is honoured only when the request
  // itself is to localhost, so even a leaked token is useless in production.
  const host = request ? new URL(request.url).hostname : "";
  if (env.RECAPTCHA_BYPASS_TOKEN && token === env.RECAPTCHA_BYPASS_TOKEN && (host === "localhost" || host === "127.0.0.1")) return true;
  if (!env.RECAPTCHA_SECRET) throw new HttpError(500, "Server misconfigured: RECAPTCHA_SECRET is not set");
  if (!token) return false;
  const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret: env.RECAPTCHA_SECRET, response: token }),
  });
  const out = await res.json();
  // The token must have been issued on our own site.
  if (out.hostname && !RECAPTCHA_HOSTS.includes(out.hostname)) return false;
  return !!out.success && Number(out.score) >= Number(env.RECAPTCHA_MIN_SCORE || 0.3);
}

// The season currently on sale, plus any workshop that has not happened yet
// (whatever season it is filed under: a workshop has its own date). A label
// that matches only a course of an older season, or a workshop that is over
// (say a workshop name used again), is saved unmatched, visible on the admin
// page, instead of being filed under the old one. If two workshops share a
// title, the next upcoming one wins. PRESALE_COURSES (wrangler.toml) are
// course codes of a later season that may be booked ahead, by alias.
async function resolveCourse(db, env, label) {
  const today = copenhagenToday();
  return db
    .prepare(
      `SELECT c.course_id, c.code, c.label, c.kind, c.price_regular, c.price_student, s.code AS season_code
       FROM course_alias a
       JOIN course c ON c.course_id = a.course_id
       JOIN season s ON s.season_id = c.season_id
       WHERE a.alias = ? AND (s.code = ? OR (c.kind = 'workshop' AND c.starts_on >= ?)
                              OR c.code IN (SELECT value FROM json_each(?)))
       ORDER BY CASE WHEN c.kind = 'workshop' AND c.starts_on >= ? THEN 0 ELSE 1 END, c.starts_on
       LIMIT 1`
    )
    .bind(normAlias(label), env.CURRENT_SEASON || "", today, JSON.stringify(csvList(env.PRESALE_COURSES)), today)
    .first();
}

// Finds a person by email, or creates one. Stores the under-30 details when
// given. Returns person_id.
export async function upsertPerson(db, p) {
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

export async function insertRegistration(db, r) {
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
    name: clean(raw.name, 80),
    email: clean(raw.email, 254).toLowerCase(),
    young: isYoung(raw.young),
    dob: clean(raw.dob, 10),
    street: clean(raw.street, 200),
    postcode: clean(raw.postcode, 10),
    city: clean(raw.city, 100),
  };
  if (!p.name) throw new HttpError(400, "Name is required");
  // Names go into emails: no links, so the form cannot be used to send spam.
  if (/https?:|www\.|[<>]/i.test(p.name)) throw new HttpError(400, "Please give just your name");
  if (!isEmail(p.email)) throw new HttpError(400, "A valid email address is required");
  if (p.young) {
    // The under-30 price is VAT-free only with a date of birth on file.
    if (!isIsoDate(p.dob)) throw new HttpError(400, "Please give your date of birth for the under-30 price");
    // Not under 30 after all: the 30+ price (incl. VAT) applies.
    if (ageOn(p.dob, copenhagenToday()) >= 30) p.young = false;
  }
  return p;
}

// ---------- Refer a friend (decided 7 Dec 2026) ----------
// Every person gets a personal invite code (sent to current students in a
// separate mail, not in the confirmation). A NEW person (email never seen
// before) signing up with someone's code gets REFERRAL_DISCOUNT_DKK off; once
// they have paid, the code's owner is owed the same amount ("owed"), and it is
// taken off their next sign-up automatically ("credited", 8 Dec 2026). Paying
// it out by hand stays for exceptions (admin page).
// With a Friend pairs (17 Dec 2026, Saman): a code takes REFERRAL_DISCOUNT_DKK
// off the PAIR, half from each person (150 -> 75 each), if at least one of the
// two is new and neither owns the code. The inviting student is owed the
// amount once (one referral row, on the first new person of the pair).

export async function ensureInviteCode(db, personId) {
  const have = await db.prepare(`SELECT code FROM invite_code WHERE person_id = ?`).bind(personId).first();
  if (have) return have.code;
  for (let tries = 0; tries < 5; tries++) {
    const code = randomRef("", 6);
    const row = await db
      .prepare(`INSERT INTO invite_code (person_id, code) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING code`)
      .bind(personId, code)
      .first();
    if (row) return row.code;
    const again = await db.prepare(`SELECT code FROM invite_code WHERE person_id = ?`).bind(personId).first();
    if (again) return again.code;
  }
  return null;
}

// Who owns this code, if it may be used: null when the code is unknown or the
// owner has used up this season's cap.
async function inviter(db, env, code) {
  if (!/^[A-Z2-9]{6}$/.test(code)) return null;
  const row = await db
    .prepare(`SELECT c.person_id, i.full_name FROM invite_code c JOIN person_identity i ON i.person_id = c.person_id WHERE c.code = ?`)
    .bind(code)
    .first();
  if (!row) return null;
  const cap = Number(env.REFERRAL_CAP || 4);
  const used = await db
    .prepare(`SELECT COUNT(*) AS n FROM referral WHERE referrer_person_id = ? AND season_code = ? AND status <> 'rejected'`)
    .bind(row.person_id, env.CURRENT_SEASON || "")
    .first();
  return used && used.n >= cap ? null : row;
}

// GET /v1/invite/<CODE> — the inviter's FIRST name only, so the form can say
// "You were invited by NAME". Nothing else about the person is revealed.
// click: the form says this visit came straight from the invite link (once per
// browser), so it is counted in invite_click. Counting must never break the
// lookup, hence the try/catch.
export async function inviteInfo(env, code, { click = false } = {}) {
  const c = clean(code, 20).toUpperCase();
  const row = await inviter(env.DB, env, c);
  if (!row) return { valid: false };
  if (click) {
    try {
      await env.DB.prepare(
        `INSERT INTO invite_click (code, day, clicks) VALUES (?, ?, 1)
         ON CONFLICT(code, day) DO UPDATE SET clicks = clicks + 1`
      ).bind(c, copenhagenToday()).run();
    } catch (e) { /* table missing or busy: the visitor still gets their answer */ }
  }
  return { valid: true, firstName: (row.full_name || "").split(" ")[0], discount: Number(env.REFERRAL_DISCOUNT_DKK || 150) };
}

// ---------- Offers (21 Dec 2026, migrations/0007_offers.sql) ----------
// "These people get X% off that course", through a personal link
// (?offer=TOKEN on the Beginners form). Which people, which course and how
// much is data (offer / offer_token rows, made with scripts/offer.py); this
// code only applies whatever offer a valid token points at. An offer comes off
// the price the person would otherwise pay (their age, ex-VAT before VAT_FROM),
// replaces With a Friend and the invite discount, and leaves referral credit
// to come off afterwards.

const OFFER_TOKEN = /^[A-Z2-9]{8}$/;

async function offerByToken(db, token) {
  if (!OFFER_TOKEN.test(token)) return null;
  return db
    .prepare(
      `SELECT t.token, t.person_id, o.offer_id, o.code, o.course_id, o.percent_off, o.label, o.headline, o.valid_until,
              c.label AS course_label, i.full_name,
              EXISTS (SELECT 1 FROM registration r WHERE r.registration_id = t.used_registration_id
                        AND r.status <> 'cancelled') AS used
       FROM offer_token t
       JOIN offer o ON o.offer_id = t.offer_id
       JOIN course c ON c.course_id = o.course_id
       JOIN person_identity i ON i.person_id = t.person_id
       WHERE t.token = ?`
    )
    .bind(token)
    .first();
}

// Why a token cannot be used right now, or null if it can.
function offerProblem(row) {
  if (!row) return "This offer link is not valid. Please check the link, or sign up without it.";
  if (row.valid_until && copenhagenToday() > row.valid_until) return "This offer has ended.";
  if (row.used) return "This offer link has already been used for a sign-up.";
  return null;
}

// GET /v1/offer/<TOKEN> — what the form needs to show the offer: the holder's
// first name, the course and the percentage. Nothing else about the person.
export async function offerInfo(env, token) {
  const row = await offerByToken(env.DB, clean(token, 20).toUpperCase());
  const problem = offerProblem(row);
  if (problem) return { valid: false, error: problem };
  return {
    valid: true,
    firstName: (row.full_name || "").split(" ")[0],
    percent: row.percent_off,
    course: row.course_label,
    headline: row.headline || null,
    validUntil: row.valid_until || null,
  };
}

export async function handleRegistration(request, env, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "Bad request");
  if (!(await verifyRecaptcha(env, data.recaptchaToken, request))) throw new HttpError(403, "Spam detected");

  const db = env.DB;
  const isPair = data.type === "pair";
  // Each class once: ["X","X"] must not count as two classes for the discount.
  const labels = [...new Set((Array.isArray(data.classes) ? data.classes : []).map((c) => clean(c, 200)).filter(Boolean))];
  if (labels.length === 0) throw new HttpError(400, "Please select at least one class");
  if (labels.length > 10) throw new HttpError(400, "Too many classes");

  // "This is a gift (surprise)" on the With a Friend form: person 1 is giving
  // the course to person 2, so person 2 gets no mail from us at all: neither
  // the confirmation nor the "payment is open" reminder (that goes to person 1
  // for both). The marker is kept at the start of each registration's comment,
  // which is where the admin page shows it and where the reminder job reads it.
  const isGift = isPair && (data.gift === true || data.gift === "Yes");
  const userComments = cleanMultiline(data.comments);
  const commentsFor = (i) =>
    [isGift ? (i === 1 ? GIFT_RECEIVER_MARK : GIFT_GIVER_MARK) : "", userComments].filter(Boolean).join("\n");
  const referral = clean(data.referral, 100);
  const form = isPair ? "friend" : FORMS.includes(data.form) ? data.form : "season";

  if (isPair && (!Array.isArray(data.people) || data.people.some((x) => !x || typeof x !== "object"))) {
    throw new HttpError(400, "A pair registration needs exactly two people");
  }
  const people = isPair ? data.people.map(readPerson) : [readPerson(data)];
  if (isPair) {
    if (people.length !== 2) throw new HttpError(400, "A pair registration needs exactly two people");
    if (people[0].email === people[1].email) throw new HttpError(400, "Please give each person their own email address");
  }

  const courses = [];
  for (const label of labels) courses.push(await resolveCourse(db, env, label));
  // Two labels that are aliases of the same course count once.
  for (let k = courses.length - 1; k >= 0; k--) {
    if (courses[k] && courses.findIndex((c) => c && c.course_id === courses[k].course_id) < k) {
      courses.splice(k, 1);
      labels.splice(k, 1);
    }
  }

  // With a Friend only where the site offers it (wrangler.toml PAIR_COURSES).
  if (isPair) {
    const allowed = clean(env.PAIR_COURSES).split(",").map((x) => x.trim()).filter(Boolean);
    if (courses.length !== 1 || !courses[0] || !allowed.includes(courses[0].code)) {
      throw new HttpError(400, "With a Friend is not available for this class");
    }
  }

  // Pay straight away: every With a Friend pair, and a sign-up made only of
  // PAY_NOW_COURSES (Beginners) and/or workshops (a workshop is one evening,
  // often before the season's payment window opens). Anything mixed with a
  // regular class pays in the normal window.
  const payNowCodes = clean(env.PAY_NOW_COURSES).split(",").map((x) => x.trim()).filter(Boolean);
  const payNow = isPair || (courses.length > 0 && courses.every((c) => c && (payNowCodes.includes(c.code) || c.kind === "workshop")));

  // Pay-now sign-ups made before VAT_FROM (we are not VAT-registered until
  // 1 Jan 2027) are paid without VAT, so a 30+ person pays the 30+ price
  // without the 25% VAT: 750 -> 600, With a Friend 600 -> 480 (Saman,
  // 9 Dec 2026). Under-30 prices carry no VAT anyway. Classes only: a
  // workshop's price in seed.sql is already the price charged on its date.
  const exVatNow = payNow && !!env.VAT_FROM && copenhagenToday() < env.VAT_FROM;
  const vatPct = Number(env.VAT_PCT || 25);
  const priceFor = (items, young, opts) =>
    priceSignup(items, env, opts).map((pr, k) =>
      exVatNow && !young && pr.amount !== null && items[k].course && items[k].course.kind === "class"
        ? { ...pr, amount: Math.round((pr.amount * 100) / (100 + vatPct)), rule: pr.rule + "+exvat", exVat: true }
        : pr
    );

  // An offer link: checked before anything is written. Never in a pair (an
  // offer replaces With a Friend); it applies only if the sign-up includes the
  // offer's course, and only for the person the link was made for.
  const offerToken = isPair ? "" : clean(data.offer, 20).toUpperCase();
  let offer = null;
  if (offerToken) {
    const row = await offerByToken(db, offerToken);
    const problem = offerProblem(row);
    if (problem) throw new HttpError(400, problem);
    if (courses.some((c) => c && c.course_id === row.course_id)) {
      const owner = await db.prepare(`SELECT person_id FROM person_email WHERE email = ?`).bind(people[0].email).first();
      if (!owner || owner.person_id !== row.person_id) {
        throw new HttpError(400, "This offer link is personal. Please sign up with the email address you used for your current course with us.");
      }
      offer = row;
    }
  }

  const inviteCode = clean(data.invite, 20).toUpperCase();
  const referrer = inviteCode ? await inviter(db, env, inviteCode) : null;
  const discountDkk = Number(env.REFERRAL_DISCOUNT_DKK || 150);
  // "New" = this email has never signed up before. Looked up before anyone is
  // upserted below.
  const isNew = [];
  for (const p of people) {
    isNew.push(referrer ? !(await db.prepare(`SELECT 1 FROM person_email WHERE email = ?`).bind(p.email).first()) : false);
  }
  // A pair splits the one discount between its two people.
  const shareDkk = isPair ? Math.floor(discountDkk / 2) : discountDkk;
  // The referral row goes on the first new person (a pair counts as one friend).
  const refereeIdx = isNew.indexOf(true);

  // The pair's combined price, for "one payment for both of you" in the mail.
  // Filled in after both people are priced (an invite code lowers it).
  let pairTotal = null;

  let pairId = null;
  let pairRef = null;
  if (isPair) {
    // A resubmit of the same pair reuses its pair (and its P-reference).
    const again = await db
      .prepare(
        `SELECT p.pair_id, p.external_ref FROM pair p
         JOIN registration r ON r.pair_id = p.pair_id AND r.status <> 'cancelled' AND r.course_id = ?
         JOIN person_email e ON e.person_id = r.person_id
         WHERE e.email IN (?, ?)
         GROUP BY p.pair_id HAVING COUNT(DISTINCT e.email) = 2 LIMIT 1`
      )
      .bind(courses[0].course_id, people[0].email, people[1].email)
      .first();
    if (again) { pairId = again.pair_id; pairRef = again.external_ref; }
  }
  if (isPair && !pairId) {
    pairRef = randomRef("P-");
    const row = await db
      .prepare(`INSERT INTO pair (external_ref, discount_label, created_at) VALUES (?, ?, ?) RETURNING pair_id`)
      .bind(pairRef, `${env.PAIR_DISCOUNT_PCT || 20}%`, nowIso())
      .first();
    pairId = row.pair_id;
  }

  let inviteApplied = false;
  let offerApplied = null;
  // Upsert both people first, so a pair can check that neither owns the code.
  const personIds = [];
  for (const p of people) personIds.push(await upsertPerson(db, p));
  const inviteOk = refereeIdx >= 0 && !personIds.includes(referrer.person_id);
  const mails = [];
  let totalCredit = 0;
  let anyExVat = false;

  let newRegistrations = 0;
  const ownerLines = [];
  let grandTotal = 0;
  let anyUnpriced = false;
  const totalsPerPerson = [];

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    const rawPerson = isPair ? data.people[i] : data;
    const personId = personIds[i];
    const prices = priceFor(courses.map((course) => ({ course, young: p.young })), p.young, { pair: isPair });
    const personExVat = prices.some((pr) => pr.exVat);
    if (personExVat) anyExVat = true;
    const myInviteCode = await ensureInviteCode(db, personId);
    // The invite discount comes off the first newly booked, priced class.
    // In a pair both people get their half, whichever of them is new.
    // An offer replaces the invite discount for the whole sign-up.
    let inviteOpen = !offer && inviteOk && (isPair || isNew[i]);
    let offerUsed = null;
    // What this person is owed for friends they invited comes off their newly
    // booked classes, oldest first, whole credits only (a 150 credit is never
    // split). Not in pairs: their price is one shared payment.
    const credits = isPair ? [] : (await db
      .prepare(`SELECT f.referral_id, f.amount_dkk, i.full_name AS friend_name FROM referral f
                JOIN person_identity i ON i.person_id = f.referee_person_id
                WHERE f.referrer_person_id = ? AND f.status = 'owed' ORDER BY f.owed_at, f.referral_id`)
      .bind(personId).all()).results;
    const creditedNames = [];
    let creditTotal = 0;

    const lines = [];
    let total = 0;
    let inserted = 0;
    for (let k = 0; k < labels.length; k++) {
      const label = labels[k];
      const course = courses[k];
      const role = normRole((data.roles && data.roles[label]) || rawPerson.role || (isPair ? "" : data.role));
      const price = prices[k];

      const existing = await existingRegistration(db, personId, course ? course.course_id : null, label);
      let amount = existing ? existing.amount_due_dkk : price.amount;
      let rule = price.rule;
      const offered = !existing && offer && course && course.course_id === offer.course_id && amount !== null;
      if (offered) {
        amount = Math.round((amount * (100 - offer.percent_off)) / 100);
        rule += `+offer-${offer.code}-${offer.percent_off}%`;
      }
      const invited = !existing && inviteOpen && course && course.kind === "class" && amount !== null;
      if (invited) {
        amount = Math.max(0, amount - shareDkk);
        rule += `+invite-${shareDkk}`;
        inviteOpen = false;
      }
      const claimed = [];
      if (!existing && course && course.kind === "class" && amount !== null) {
        while (credits.length && amount >= credits[0].amount_dkk) {
          const c = credits.shift();
          // Claim it first, so two sign-ups at once cannot both use it.
          const ok = await db
            .prepare(`UPDATE referral SET status = 'credited', credited_at = datetime('now') WHERE referral_id = ? AND status = 'owed' RETURNING referral_id`)
            .bind(c.referral_id).first();
          if (!ok) continue;
          amount -= c.amount_dkk;
          claimed.push(c);
        }
        if (claimed.length) {
          const sum = claimed.reduce((t, c) => t + c.amount_dkk, 0);
          rule += `+credit-${sum}`;
          creditTotal += sum;
          creditedNames.push(...claimed.map((c) => (c.friend_name || "").split(" ")[0]));
        }
      }
      if (!existing) {
        inserted++;
        const regId = await insertRegistration(db, {
          personId, courseId: course ? course.course_id : null, role, young: p.young, form, referral,
          pairId, discountLabel: isPair ? `${env.PAIR_DISCOUNT_PCT || 20}%` + (invited ? ` + invite ${inviteCode}` : "")
            : offered ? `${offer.label} ${offer.percent_off}%`
            : invited ? `invite ${inviteCode}` : price.rule.startsWith("multi") ? price.rule.slice(6) : null,
          amount, rule, inputs: { ...price.inputs, invite: invited ? inviteCode : undefined, offer: offered ? offer.token : undefined, credits: claimed.length ? claimed.map((c) => c.referral_id) : undefined },
          comments: commentsFor(i), postedLabel: label,
        });
        if (offered) {
          await db.prepare(`UPDATE offer_token SET used_registration_id = ?, used_at = datetime('now') WHERE token = ?`)
            .bind(regId, offer.token).run();
          offerUsed = { label: offer.label, percent: offer.percent_off };
        }
        for (const c of claimed) {
          await db.prepare(`UPDATE referral SET credited_registration_id = ? WHERE referral_id = ?`).bind(regId, c.referral_id).run();
        }
      }
      if (invited && i === refereeIdx) {
        await db
          .prepare(`INSERT INTO referral (code, referrer_person_id, referee_person_id, season_code, amount_dkk)
                    VALUES (?, ?, ?, ?, ?) ON CONFLICT(referee_person_id) DO NOTHING`)
          .bind(inviteCode, referrer.person_id, personId, env.CURRENT_SEASON || "", discountDkk)
          .run();
      }
      if (invited) inviteApplied = true;
      if (amount === null || amount === undefined) anyUnpriced = true;
      else total += Number(amount);
      const display = course ? course.label : label;
      lines.push({
        label: display, role, amount: amount ?? null,
        code: course && course.kind === "class" ? course.code : null,
        // A workshop's code is its event file name, so this is its page (with "Add to calendar").
        eventUrl: course && course.kind === "workshop" && env.SITE_URL ? `${env.SITE_URL}/events/${course.code}/` : null,
      });
      ownerLines.push({ person: p.name, label: display + (course ? "" : " (UNMATCHED)"), role, amount: amount ?? null });
    }
    grandTotal += total;
    if (isPair) totalsPerPerson.push(lines.some((l) => l.amount === null) ? null : total);

    mails.push({ i, p, personId, inserted, build: () => confirmationEmail(env, {
      name: p.name,
      lines,
      totalDue: lines.some((l) => l.amount === null) ? null : total,
      pairRef,
      partnerName: isPair ? people[1 - i].name : null,
      payNow,
      pairTotal,
      gift: isGift,
      inviteCode: myInviteCode,
      invitedBy: inviteApplied && inserted > 0 ? { name: referrer.full_name, amount: discountDkk, each: isPair ? shareDkk : null } : null,
      credit: creditTotal ? { amount: creditTotal, friends: creditedNames } : null,
      exVat: personExVat && inserted > 0,
      offer: offerUsed,
    }) });
    if (offerUsed) offerApplied = offerUsed;
    totalCredit += creditTotal;
    newRegistrations += inserted;
  }

  if (isPair) pairTotal = totalsPerPerson.every((a) => a !== null) ? totalsPerPerson.reduce((s, a) => s + a, 0) : null;

  for (const { i, p, personId, inserted, build } of mails) {
    const mail = build();
    // A resubmit of something already registered sends nothing again, and no
    // address gets more than a few mails a day through the form.
    // A surprise gift: the receiver (person 2) must not hear from us.
    if (inserted > 0 && !(isGift && i === 1)) {
      const recent = await db
        .prepare(`SELECT COUNT(*) AS n FROM email_outbox WHERE to_address = ? AND created_at > datetime('now', '-1 day')`)
        .bind(p.email)
        .first();
      if (!recent || recent.n < 3) {
        await queueEmail(db, { kind: "confirmation", to: p.email, subject: mail.subject, body: mail.body, personId });
      }
    }
  }

  if (isPair) {
    await db.prepare(`UPDATE pair SET total_amount_dkk = ? WHERE pair_id = ?`).bind(anyUnpriced ? null : grandTotal, pairId).run();
  }

  if (env.NOTIFY_EMAIL && newRegistrations > 0) {
    const copy = ownerCopyEmail({
      form, people, lines: ownerLines, totalDue: anyUnpriced ? null : grandTotal, comments: commentsFor(0), referral,
    });
    await queueEmail(db, { kind: "owner_copy", to: env.NOTIFY_EMAIL, subject: copy.subject, body: copy.body });
  }

  return { result: "success", pairId: pairRef, amount: anyUnpriced ? null : grandTotal, payNow, exVat: anyExVat, inviteApplied, offer: offerApplied, credit: totalCredit, gift: isGift };
}
