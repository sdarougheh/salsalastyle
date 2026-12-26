// POST /v1/registrations — every registration form on the site posts here.
//
// The payload shapes are the ones the forms already send to the Apps Script,
// so switching a form over is a change of URL and nothing else:
//
//   single person (season / beginner / workshop forms)
//     { form?, name, email, young: "Yes"|"No", classes: [label, ...],
//       roles?: { label: "Lead"|"Follow"|"Either" }, role?, comments, referral,
//       dob?, street?, postcode?, city?, submissionId?, recaptchaToken }
//     name may be empty when the email is already known (see lookupEmail).
//
//   With a Friend
//     { type: "pair", classes: [label], people: [ {name, email, young, dob,
//       street, postcode, city, role}, {...} ], comments, referral, submissionId?, recaptchaToken }
//
// Repeat customers (25 Dec 2026): a person IS their email address. What we
// have on file about them (name, date of birth, address) is never overwritten
// from a form, only filled in where it is missing. One email can hold one
// sign-up per class: another one is refused (409, code "already_registered"),
// except when it is the same submit sent again (submissionId).
//
// Any `amount` the page sends is ignored: prices are computed here.

import { capacityOf,
  HttpError, clean, cleanMultiline, normAlias, isEmail, isIsoDate, ageOn, isPlausibleDob,
  copenhagenToday, nowIso, randomRef, pairClosed,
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
      `SELECT c.course_id, c.code, c.label, c.kind, c.price_regular, c.price_student, c.starts_on, c.season_id, s.code AS season_code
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

// What we have on file for an email address, or null if we don't know it.
async function personOnFile(db, email) {
  const row = await db
    .prepare(
      `SELECT p.person_id, i.full_name, i.date_of_birth, i.street, p.postcode, p.city
       FROM person_email e
       JOIN person p ON p.person_id = e.person_id
       JOIN person_identity i ON i.person_id = e.person_id
       WHERE e.email = ? AND i.full_name <> '' LIMIT 1`
    )
    .bind(email)
    .first();
  if (!row) return null;
  return {
    personId: row.person_id,
    name: row.full_name,
    // An impossible date of birth counts as missing.
    dob: isPlausibleDob(row.date_of_birth) ? row.date_of_birth : null,
    addressComplete: !!(row.street && row.postcode && row.city),
  };
}

// POST /v1/lookup { email, recaptchaToken } — for the forms: do we already
// have this person's details? Answers yes or no only, never the details.
//   askDetails  the under-30 box stays open: no (possible) date of birth on
//               file, or under 30 without the address SKAT wants with it.
// Someone we only know as the receiver of a surprise gift counts as unknown:
// "Repeat customer" would give the gift away.
export async function lookupEmail(request, env, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "Bad request");
  if (!(await verifyRecaptcha(env, data.recaptchaToken, request))) throw new HttpError(403, "Spam detected");
  const email = clean(data.email, 254).toLowerCase();
  const rec = isEmail(email) ? await personOnFile(env.DB, email) : null;
  if (!rec || (await onlyGiftReceiver(env.DB, rec.personId))) return { known: false };
  const young = rec.dob && ageOn(rec.dob, copenhagenToday()) < 30;
  return { known: true, askDetails: !rec.dob || (young && !rec.addressComplete) };
}

async function onlyGiftReceiver(db, personId) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN substr(COALESCE(comments, ''), 1, ?) = ? THEN 1 ELSE 0 END) AS gifts
              FROM registration WHERE person_id = ?`)
    .bind(GIFT_RECEIVER_MARK.length, GIFT_RECEIVER_MARK, personId)
    .first();
  return row.n > 0 && row.gifts === row.n;
}

// Finds a person by email, or creates one, and stores the under-30 details
// (p.young with a p.dob). Returns person_id. For someone we know, only what is
// missing is filled in: whoever types an email address into a form must not be
// able to change that person's record. `overwrite` is for the admin page.
export async function upsertPerson(db, p, { overwrite = false } = {}) {
  const today = copenhagenToday();
  const row = await db.prepare(`SELECT person_id FROM person_email WHERE email = ?`).bind(p.email).first();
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
    const have = await personOnFile(db, p.email);
    if (overwrite || !have || !have.dob) {
      await db.batch([
        db.prepare(`UPDATE person_identity SET date_of_birth = ? WHERE person_id = ?`).bind(p.dob, personId),
        db.prepare(`UPDATE person SET birth_year = ? WHERE person_id = ?`).bind(Number(p.dob.slice(0, 4)), personId),
      ]);
    }
    // An address is one thing: half an old one is replaced as a whole, never
    // mixed with half a new one.
    if (overwrite || !have || !have.addressComplete) {
      await db.batch([
        db.prepare(`UPDATE person_identity SET street = COALESCE(NULLIF(?, ''), street) WHERE person_id = ?`).bind(p.street, personId),
        db.prepare(
          `UPDATE person SET postcode = COALESCE(NULLIF(?, ''), postcode), city = COALESCE(NULLIF(?, ''), city),
                  country = COALESCE(country, 'DK'), address_recorded_on = ?, updated_at = datetime('now')
           WHERE person_id = ?`
        ).bind(p.postcode, p.city, today, personId),
      ]);
    }
  }
  return personId;
}

// This person's live sign-up for this course (not cancelled), if any.
async function existingRegistration(db, personId, courseId, postedLabel) {
  if (!personId) return null;
  const cols = "registration_id, amount_due_dkk, registered_at, pair_id, dedupe_key, status";
  if (courseId) {
    return db
      .prepare(`SELECT ${cols} FROM registration
                WHERE person_id = ? AND course_id = ? AND status <> 'cancelled' LIMIT 1`)
      .bind(personId, courseId)
      .first();
  }
  return db
    .prepare(`SELECT ${cols} FROM registration
              WHERE person_id = ? AND course_id IS NULL AND posted_label = ? AND status <> 'cancelled'
                AND registered_at > datetime('now', '-1 day') LIMIT 1`)
    .bind(personId, postedLabel)
    .first();
}

// The same submit sent again (a lost connection, a double click) must end on
// the success page, not in "already signed up". The forms send a submissionId,
// new for every page load and after every success. A page from before 25 Dec
// 2026 has none: then the same name within ten minutes counts as a resend.
function isResend(existing, { submissionId, isPair, postedName, storedName }) {
  if (isPair && !existing.pair_id) return false;
  if (submissionId) return (existing.dedupe_key || "").startsWith(`web:${submissionId}:`);
  const age = Date.now() - Date.parse(existing.registered_at);
  return age < 10 * 60 * 1000 && normAlias(postedName) === normAlias(storedName);
}

const listOf = (a) => (a.length < 2 ? a[0] : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

const FRIEND_HINT = "Signing up a friend? Please use their own email address. No second address? Write to info@salsalastyle.dk.";

// taken: [{ who, label, receiver }] — what is already booked.
function alreadyRegistered(taken, { isPair, others }) {
  const labels = [...new Set(taken.map((t) => t.label))];
  let text;
  if (isPair) {
    text = `${listOf([...new Set(taken.map((t) => t.who))])} already ${taken.length > 1 ? "have a sign-up" : "has a sign-up"} for ` +
      `${listOf(labels)} with this email address, so nothing was saved. Please write to info@salsalastyle.dk and we will sort it out.`;
  } else if (taken.every((t) => t.waiting)) {
    text = `You're already on the waiting list for ${listOf(labels)}. ` +
      (others ? `Please untick ${labels.length > 1 ? "them" : "it"} and submit again for the rest.` : "There is nothing more to do: we'll email you if a spot opens up.");
  } else if (taken.some((t) => t.receiver)) {
    // A surprise gift: stop a second payment without saying what it is.
    text = `There is already a sign-up for ${listOf(labels)} with this email address. Please don't pay anything, and write to info@salsalastyle.dk.`;
  } else {
    text = `You're already signed up for ${listOf(labels)} with this email address. ` +
      (others ? `Please untick ${labels.length > 1 ? "them" : "it"} and submit again for the rest. ` : `There is nothing more to do: your confirmation email has the payment details. `) +
      FRIEND_HINT;
  }
  return new HttpError(409, text, { code: "already_registered", classes: labels });
}

// Is this another person's name? Compares first names only, so "Anders" and
// "Anders Melchiorsen" are the same. Only used to flag a sign-up for us to
// look at, never to refuse one.
function otherName(posted, stored) {
  const first = (n) => clean(n).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(" ")[0];
  return !!posted && first(posted) !== first(stored);
}

// The person's live classes in the season(s) of the classes being booked now,
// without those classes themselves.
async function bookedClasses(db, personId, courses) {
  const now = courses.filter((c) => c && c.kind === "class");
  if (!now.length) return [];
  const { results } = await db
    .prepare(
      `SELECT DISTINCT c.course_id, c.code, c.label, c.kind, c.price_regular, c.price_student, c.starts_on, c.season_id
       FROM registration r JOIN course c ON c.course_id = r.course_id
       WHERE r.person_id = ? AND r.status = 'registered' AND c.kind = 'class'
         AND c.season_id IN (SELECT value FROM json_each(?)) AND c.course_id NOT IN (SELECT value FROM json_each(?))`
    )
    .bind(personId, JSON.stringify(now.map((c) => c.season_id)), JSON.stringify(now.map((c) => c.course_id)))
    .all();
  return results;
}

// dedupe_key is unique for ever, also for a sign-up that was cancelled since.
async function freeKey(db, key) {
  const used = await db.prepare(`SELECT 1 FROM registration WHERE dedupe_key = ?`).bind(key).first();
  return used ? `${key}:${crypto.randomUUID()}` : key;
}

// r.capacity (optional) is checked inside the INSERT itself, so two sign-ups
// at the same moment cannot both take the last place. Returns null when full.
// While people are on the waiting list a place belongs to them, so it is full
// for everyone else. r.status is 'registered' unless given ('waitlist').
export async function insertRegistration(db, r) {
  const capacity = r.capacity ?? null;
  const row = await db
    .prepare(
      `INSERT INTO registration (person_id, course_id, registered_at, role, is_young, form, referral,
                                 pair_id, discount_label, amount_due_dkk, status, comments, dedupe_key, posted_label)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE ? IS NULL OR ((SELECT COUNT(*) FROM registration WHERE course_id = ? AND status NOT IN ('cancelled','waitlist')) < ?
                           AND NOT EXISTS (SELECT 1 FROM registration WHERE course_id = ? AND status = 'waitlist'))
       RETURNING registration_id`
    )
    .bind(
      r.personId, r.courseId, nowIso(), r.role, r.young ? 1 : 0, r.form, r.referral || null,
      r.pairId || null, r.discountLabel || null, r.amount, r.status || "registered", r.comments || null,
      r.dedupeKey || "web:" + crypto.randomUUID(), r.postedLabel,
      capacity, r.courseId, capacity, r.courseId
    )
    .first();
  if (!row) return null;
  await db
    .prepare(`INSERT INTO price_quote (registration_id, amount_dkk, rule, inputs_json) VALUES (?, ?, ?, ?)`)
    .bind(row.registration_id, r.amount, r.rule, JSON.stringify(r.inputs))
    .run();
  return row.registration_id;
}

// Free places on a course, or null if it has no limit. None while there is a
// waiting list: a place that opens up goes to the people on it (admin page,
// "Give spot"), not to whoever happens to open the form next.
async function placesLeft(db, env, course) {
  const capacity = course ? capacityOf(env, course) : null;
  if (capacity === null) return null;
  const row = await db
    .prepare(`SELECT COUNT(*) FILTER (WHERE status NOT IN ('cancelled','waitlist')) AS n,
                     COUNT(*) FILTER (WHERE status = 'waitlist') AS waiting
              FROM registration WHERE course_id = ?`)
    .bind(course.course_id)
    .first();
  return row.waiting ? 0 : Math.max(0, capacity - row.n);
}

// Every event has a waiting list once it is full. Season classes do not (yet):
// their forms have no way to join one, and discounts would need a decision.
const hasWaitlist = (course) => !!course && course.kind === "workshop";

function fullyBooked(labels, others) {
  return new HttpError(409, `${listOf(labels)} ${labels.length > 1 ? "are" : "is"} fully booked. ` +
    (others ? `Please untick ${labels.length > 1 ? "them" : "it"} and submit again for the rest. ` : "") +
    "Write to info@salsalastyle.dk and we'll let you know if a place opens up.", { code: "full", classes: labels });
}

// GET /v1/full — the classes and workshops with no place left, by label, so
// the forms can say so before anyone fills them in. `left` has the number of
// places for those that are nearly full (Saman, 25 Dec 2026: 5 or fewer); the
// rest are not mentioned, so nobody sees how many have signed up. `waitlist`:
// those of `full` that take people on a waiting list.
const SHOW_PLACES_FROM = 5;
export async function fullCourses(env) {
  const { results } = await env.DB
    .prepare(`SELECT course_id, code, label, kind FROM course WHERE starts_on >= ? OR code IN (SELECT value FROM json_each(?))`)
    .bind(copenhagenToday(), JSON.stringify(csvList(env.COURSE_CAPACITY).map((x) => x.split("=")[0].trim())))
    .all();
  const full = [];
  const waitlist = [];
  const left = {};
  for (const course of results) {
    const places = await placesLeft(env.DB, env, course);
    if (places === 0) {
      full.push(course.label);
      if (hasWaitlist(course)) waitlist.push(course.label);
    } else if (places !== null && places <= SHOW_PLACES_FROM) left[course.label] = places;
  }
  return { full, left, waitlist };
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
  // Names go into emails: no links, so the form cannot be used to send spam.
  if (/https?:|www\.|[<>]/i.test(p.name)) throw new HttpError(400, "Please give just your name");
  if (!isEmail(p.email)) throw new HttpError(400, "A valid email address is required");
  return p;
}

// Joins what the form says with what we have on file, before anything is
// written. Adds p.rec (on file, or null) and p.youngFor(course).
//
// Under 30 is judged on the day the course starts, by the date of birth: the
// one on file if we have it (whatever the box says), else the one posted. The
// under-30 price is VAT-free only with date of birth AND address on file, so
// someone whose address is missing is asked again, and pays 30+ without it.
async function matchPerson(db, p) {
  const today = copenhagenToday();
  p.postedName = p.name;
  p.rec = await personOnFile(db, p.email);
  if (p.rec) p.name = p.rec.name;
  if (!p.name) throw new HttpError(400, "Please fill in your name", { code: "details_needed" });
  p.mismatch = !!p.rec && otherName(p.postedName, p.rec.name);

  let dob = p.rec && p.rec.dob && (p.rec.addressComplete || p.young || ageOn(p.rec.dob, today) >= 30) ? p.rec.dob : null;
  if (!dob && p.young) {
    if (!isIsoDate(p.dob)) throw new HttpError(400, "Please give your date of birth for the under-30 price", { code: "details_needed" });
    if (!isPlausibleDob(p.dob, today)) throw new HttpError(400, "Please check your date of birth: the year does not look right", { code: "details_needed" });
    dob = p.dob;
  }
  p.youngFor = (course) => !!dob && ageOn(dob, (course && course.starts_on) || today) < 30;
  // Not under 30 after all: the date of birth and address are not kept.
  p.young = p.young && !!dob && ageOn(dob, today) < 30 && isPlausibleDob(p.dob, today);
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
  const commentsFor = (i) => [
    isGift ? (i === 1 ? GIFT_RECEIVER_MARK : GIFT_GIVER_MARK) : "",
    people[i].mismatch ? `CHECK NAME: signed up as "${people[i].postedName}" with the email of ${people[i].name}` : "",
    userComments,
  ].filter(Boolean).join("\n");
  const submissionId = /^[0-9a-f-]{36}$/i.test(clean(data.submissionId, 40)) ? clean(data.submissionId, 40).toLowerCase() : null;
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

  for (const p of people) await matchPerson(db, p);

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
    if (pairClosed(env.PAIR_LAST_DAYS, courses[0].code, copenhagenToday())) {
      throw new HttpError(400, "With a Friend closed for sign-ups. You can both still join: please each sign up on the beginners form.");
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
  // pricing.js does the arithmetic (basis, then one percentage per class).
  // Switched off since 26 Dec 2026 (VAT_FROM is empty): 30+ pay the full 750.
  const exVatNow = payNow && !!env.VAT_FROM && copenhagenToday() < env.VAT_FROM;

  // One sign-up per class and email. Checked before anything is written; a
  // resend of the same submit goes through and changes nothing.
  const existing = [];
  const taken = [];
  for (const p of people) {
    const row = [];
    for (let k = 0; k < labels.length; k++) {
      const e = await existingRegistration(db, p.rec && p.rec.personId, courses[k] ? courses[k].course_id : null, labels[k]);
      row.push(e);
      if (e && !isResend(e, { submissionId, isPair, postedName: p.postedName, storedName: p.name })) {
        taken.push({ who: p.postedName || p.email, label: courses[k] ? courses[k].label : labels[k], k,
          waiting: e.status === "waitlist", receiver: await onlyGiftReceiver(db, p.rec.personId) });
      }
    }
    existing.push(row);
  }
  if (taken.length) throw alreadyRegistered(taken, { isPair, others: labels.length > new Set(taken.map((t) => t.k)).size });

  // Room for everyone in this sign-up? A resend already has its place.
  // data.waitlist: the classes they ask to be put on the waiting list for. Only
  // then does anyone land on it: never as a surprise instead of a place, and
  // never the other way round (a place has to be paid for).
  const askedToWait = new Set((!isPair && Array.isArray(data.waitlist) ? data.waitlist : []).map((c) => clean(c, 200)));
  const waiting = labels.map((_, k) => existing.some((row) => row[k] && row[k].status === "waitlist"));
  const full = [];
  const open = [];
  for (let k = 0; k < labels.length; k++) {
    const needed = existing.filter((row) => !row[k]).length;
    if (!needed) continue;
    const left = await placesLeft(db, env, courses[k]);
    const isFull = left !== null && left < needed;
    if (isFull && askedToWait.has(labels[k]) && hasWaitlist(courses[k])) waiting[k] = true;
    else if (isFull) full.push(courses[k].label);
    else if (askedToWait.has(labels[k])) open.push(courses[k] ? courses[k].label : labels[k]);
  }
  if (full.length) throw fullyBooked(full, labels.length > full.length);
  if (open.length) {
    throw new HttpError(409, `Good news: a spot just opened up for ${listOf(open)}. Submit again to take it.`, { code: "spot_open", classes: open });
  }

  // An offer link: checked before anything is written. Never in a pair (an
  // offer replaces With a Friend); it applies only if the sign-up includes the
  // offer's course, and only for the person the link was made for. Whether it
  // beats the two-class discount on its class is decided in pricing.js.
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
    // A resend of the same pair reuses its pair (and its P-reference).
    const again = existing.flat().find((e) => e && e.pair_id);
    if (again) {
      pairId = again.pair_id;
      pairRef = (await db.prepare(`SELECT external_ref FROM pair WHERE pair_id = ?`).bind(pairId).first()).external_ref;
    }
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
    const existings = existing[i];
    // Classes they booked earlier in the same season count towards the
    // two-class discount of the new one (their own price stays as it was).
    const earlier = isPair ? [] : await bookedClasses(db, personId, courses);
    // The invite discount comes off the first newly booked, priced class.
    // In a pair both people get their half, whichever of them is new.
    // An offer replaces the invite discount for the whole sign-up.
    const inviteOpen = !offer && inviteOk && (isPair || isNew[i]);
    const prices = priceSignup(
      [...courses.map((course, k) => ({ course, young: p.youngFor(course), existing: !!existings[k] })),
        ...earlier.map((course) => ({ course, young: p.youngFor(course), existing: true }))],
      env,
      { pair: isPair, exVat: exVatNow, offer: isPair ? null : offer, inviteDkk: inviteOpen ? shareDkk : 0, inviteCode }
    ).slice(0, courses.length);
    const personExVat = prices.some((pr) => pr.exVat);
    if (personExVat) anyExVat = true;
    const myInviteCode = await ensureInviteCode(db, personId);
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

      const existing = existings[k];
      let amount = existing ? existing.amount_due_dkk : price.amount;
      let rule = price.rule;
      const offered = !existing && price.offered;
      const invited = !existing && price.invited;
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
          personId, courseId: course ? course.course_id : null, role, young: p.youngFor(course), form, referral,
          pairId, discountLabel: price.label,
          amount, rule, inputs: { ...price.inputs, invite: invited ? inviteCode : undefined, offer: offered ? offer.token : undefined, credits: claimed.length ? claimed.map((c) => c.referral_id) : undefined },
          comments: commentsFor(i), postedLabel: label,
          capacity: course && !waiting[k] ? capacityOf(env, course) : null,
          status: waiting[k] ? "waitlist" : "registered",
          dedupeKey: submissionId ? await freeKey(db, `web:${submissionId}:${personId}:${course ? course.course_id : normAlias(label)}`) : null,
        });
        // Someone else took the last place since the check above.
        if (!regId) {
          for (const c of claimed) {
            await db.prepare(`UPDATE referral SET status = 'owed', credited_at = NULL WHERE referral_id = ?`).bind(c.referral_id).run();
          }
          throw fullyBooked([course.label], false);
        }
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
      if (waiting[k]) { /* nothing to pay unless they get a place */ }
      else if (amount === null || amount === undefined) anyUnpriced = true;
      else total += Number(amount);
      const display = course ? course.label : label;
      lines.push({
        label: display, role, amount: waiting[k] ? 0 : amount ?? null, waiting: waiting[k],
        code: course && course.kind === "class" ? course.code : null,
        // A workshop's code is its event file name, so this is its page (with "Add to calendar").
        eventUrl: course && course.kind === "workshop" && env.SITE_URL ? `${env.SITE_URL}/events/${course.code}/` : null,
      });
      ownerLines.push({ person: p.name, label: display + (course ? "" : " (UNMATCHED)") + (waiting[k] ? " (WAITING LIST)" : ""), role, amount: amount ?? null });
    }
    grandTotal += total;
    if (isPair) totalsPerPerson.push(lines.some((l) => l.amount === null) ? null : total);

    mails.push({ i, p, personId, inserted, build: () => confirmationEmail(env, {
      name: p.name,
      lines,
      totalDue: lines.some((l) => l.amount === null) ? null : total,
      pairRef,
      partnerName: isPair ? people[1 - i].postedName : null,
      savedDetails: inserted > 0 && !!p.rec && p.young && (!p.rec.dob || !p.rec.addressComplete),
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

  return { result: "success", pairId: pairRef, amount: anyUnpriced ? null : grandTotal, payNow, exVat: anyExVat, inviteApplied, offer: offerApplied, credit: totalCredit, gift: isGift, waitlist: courses.filter((_, k) => waiting[k]).map((c) => c.label) };
}
