// Email: queue in D1, send from the cron.
//
// A registration only ever *queues* mail, so a provider outage can never fail
// a sign-up (the rule the Apps Script's try/catch around sendConfirmationEmail
// already encoded). The cron sends whatever is queued when BREVO_API_KEY is
// set; until then mail stays queued and is visible on the admin page.

import { copenhagenToday } from "./util.js";

// A With a Friend pair signed up as a surprise gift: these open the comment of
// the giver's and the receiver's registration. The receiver gets no mail.
export const GIFT_GIVER_MARK = "GIFT (surprise): giver. No mail to person 2.";
export const GIFT_RECEIVER_MARK = "GIFT (surprise): receiver. Send no mail.";

// Who gets a "payment is open" reminder, and for what. rows: unpaid-or-not
// registrations with { person_id, full_name, email, label, amount_due_dkk,
// paid, pair_id, comments }. A gift receiver is never mailed: what they owe is
// added to the giver's reminder instead.
export function groupPaymentReminders(rows) {
  const isReceiver = (r) => (r.comments || "").startsWith(GIFT_RECEIVER_MARK);
  const giverOf = new Map(); // pair_id -> the giver's row
  for (const r of rows) if (r.pair_id && !isReceiver(r)) giverOf.set(r.pair_id, r);
  const people = new Map();
  for (const r of rows) {
    if (r.amount_due_dkk !== null && r.paid >= r.amount_due_dkk) continue;
    let to = r;
    let label = r.label;
    if (isReceiver(r)) {
      to = giverOf.get(r.pair_id);
      if (!to) continue; // no giver to ask: stay silent rather than spoil the gift
      label = `${r.label} (your gift to ${r.full_name.split(" ")[0] || r.full_name})`;
    }
    const p = people.get(to.person_id) || { name: to.full_name, email: to.email, lines: [], total: 0, unknown: false };
    p.lines.push({ label, amount: r.amount_due_dkk });
    if (r.amount_due_dkk === null) p.unknown = true;
    else p.total += r.amount_due_dkk - r.paid;
    people.set(to.person_id, p);
  }
  return people;
}

export async function queueEmail(db, { kind, to, subject, body, personId = null, dedupeKey = null }) {
  if (!to) return;
  await db
    .prepare(
      `INSERT INTO email_outbox (kind, to_address, subject, body_text, person_id, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(dedupe_key) DO NOTHING`
    )
    .bind(kind, to, subject, body, personId, dedupeKey)
    .run();
}

// payNow: a Beginners-only sign-up or a With a Friend pair pays straight away,
// even before PAYMENT_OPENS (Saman's decision, 7 Dec 2026); so does a sign-up
// made only of workshops. Everyone else waits for the payment window.
function paymentParagraph(env, totalDue, { payNow = false, pairTotal = null } = {}) {
  const amount = totalDue !== null ? `${totalDue} DKK` : "the amount for your classes";
  if (pairTotal !== null && payNow) {
    return (
      `Please pay ${pairTotal} DKK for both of you now, in one payment, by MobilePay to Box ${env.MOBILEPAY_BOX}:\n` +
      `${env.MOBILEPAY_URL}\nYour places are confirmed once we have received your payment.`
    );
  }
  const paymentOpen = copenhagenToday() >= env.PAYMENT_OPENS;
  if (paymentOpen || payNow) {
    return (
      `Please pay ${amount} by MobilePay to Box ${env.MOBILEPAY_BOX}:\n${env.MOBILEPAY_URL}\n` +
      `Your place is confirmed once we have received your payment.`
    );
  }
  return (
    `Please don't pay yet. Payment opens on ${env.PAYMENT_OPENS_TEXT}: please pay ${amount} ` +
    `between ${env.PAYMENT_OPENS_TEXT} and ${env.PAY_BY_TEXT} to keep your place. ` +
    `We'll send you a reminder with the payment details on ${env.PAYMENT_OPENS_TEXT}.`
  );
}

const listNames = (names) => {
  const n = names.filter(Boolean);
  if (!n.length) return "your friends";
  return n.length === 1 ? n[0] : n.slice(0, -1).join(", ") + " and " + n[n.length - 1];
};

function roleText(role) {
  return role === "lead" ? "lead" : role === "follow" ? "follow" : role === "either" ? "either role" : null;
}

// lines: [{ label, role, amount }]
// The printable gift card for a course; the default one carries the New Year
// 2027 dates. A course sold ahead (PRESALE_COURSES) needs its own dated card.
const GIFT_CARDS = { "spring-2027-beginners": "salsa-la-style-gift-card-spring-2027.pdf" };
const giftCardFor = (lines) =>
  (lines.map((l) => GIFT_CARDS[l.code]).find(Boolean)) || "salsa-la-style-gift-card.pdf";

export function confirmationEmail(env, { name, lines, totalDue, pairRef = null, partnerName = null, payNow = false, pairTotal = null, gift = false, inviteCode = null, invitedBy = null, credit = null, exVat = false, offer = null, savedDetails = false }) {
  const waiting = lines.filter((l) => l.waiting);
  lines = lines.filter((l) => !l.waiting);
  const saved = savedDetails ? `\nWe saved the date of birth and address given with this sign-up. Not you? Please reply to this email.\n` : "";
  if (!lines.length) return waitlistEmail(env, { name, waiting, saved });
  const classLines = lines
    .map((l) => {
      const role = roleText(l.role);
      const price = l.amount !== null ? ` — ${l.amount} DKK` : "";
      const cal = l.code && env.API_URL ? `\n    Add to your calendar: ${env.API_URL}/v1/calendar/${l.code}`
        : l.eventUrl ? `\n    Details and add to your calendar: ${l.eventUrl}` : "";
      return `  • ${l.label}${role ? ` (${role})` : ""}${price}${cal}`;
    })
    .join("\n");
  const pairText = pairRef && gift
    ? `\nThis is a gift for ${partnerName}, so we have NOT emailed ${partnerName.split(" ")[0] || partnerName}: ` +
      `this mail went only to you. Please pay for both of you in one payment, ` +
      `and write ${pairRef} in the MobilePay comment.\n` +
      `\nYour gift card to print, fold and hand over:\n${env.SITE_URL}/assets/gift/${giftCardFor(lines)}\n`
    : pairRef
    ? `\nYou signed up together with ${partnerName}. One of you pays for both, in one payment, ` +
      `and please write ${pairRef} in the MobilePay comment.\n`
    : "";
  const body =
    `Hi ${name.split(" ")[0] || name},\n\n` +
    `Thank you for signing up with Salsa LA-Style! You are registered for:\n\n${classLines}\n` +
    pairText +
    (invitedBy ? `\nThe price includes ${invitedBy.each ? `${invitedBy.amount} DKK off for the two of you (${invitedBy.each} each)` : `${invitedBy.amount} DKK off`} because ${invitedBy.name.split(" ")[0]} invited you. Welcome!\n` : "") +
    (offer ? `\nThe price includes ${offer.percent}% off: ${offer.label}.\n` : "") +
    (exVat ? `\nYou get our price without VAT, because you sign up and pay before 1 January 2027, when we start charging VAT.\n` : "") +
    (credit ? `\nThe price includes ${credit.amount} DKK credit because ${listNames(credit.friends)} joined through your invite. Thank you!\n` : "") +
    saved +
    `\n${paymentParagraph(env, totalDue, { payNow, pairTotal })}\n\n` +
    (waiting.length ? `You're also on the waiting list for:\n\n${waitingLines(waiting)}\n\nPlease don't pay for this yet. ${IF_A_SPOT_OPENS}\n\n` : "") +
    `Classes are at DWM Studios, Heimdalsgade 35, 2nd floor, 2200 Copenhagen.\n` +
    `Questions? Just reply to this email.\n\n` +
    `See you on the dance floor!\nSalsa LA-Style\n${env.SITE_URL}\n`;
  return { subject: "You're signed up — Salsa LA-Style", body };
}

const IF_A_SPOT_OPENS = "If a spot opens up, we'll email you with the payment details.";
const waitingLines = (lines) =>
  lines.map((l) => `  • ${l.label}${l.eventUrl ? `\n    Details: ${l.eventUrl}` : ""}`).join("\n");

function waitlistEmail(env, { name, waiting, saved = "" }) {
  const body =
    `Hi ${name.split(" ")[0] || name},\n\n` +
    `You're on the waiting list for:\n\n${waitingLines(waiting)}\n\n` +
    `Please don't pay yet. ${IF_A_SPOT_OPENS}\n${saved}\n` +
    `Changed your mind, or any questions? Just reply to this email.\n\n` +
    `Hope to see you on the dance floor!\nSalsa LA-Style\n${env.SITE_URL}\n`;
  return { subject: "You're on the waiting list — Salsa LA-Style", body };
}

// Someone on the waiting list gets a place (admin page, "Give spot").
export function spotOpenEmail(env, { name, label, amount, eventUrl }) {
  const body =
    `Hi ${name.split(" ")[0] || name},\n\n` +
    `Good news: a spot opened up, and it's yours!\n\n${waitingLines([{ label, eventUrl }])}\n\n` +
    (amount !== 0 ? `Please pay ${amount ? `${amount} DKK` : "the price on the event page"} by MobilePay to Box ${env.MOBILEPAY_BOX}:\n${env.MOBILEPAY_URL}\n` +
      `Your place is confirmed once we have received your payment.\n\n` : "") +
    `Can't make it anymore? Please reply to this email, so we can give the spot to the next person.\n\n` +
    `See you on the dance floor!\nSalsa LA-Style\n${env.SITE_URL}\n`;
  return { subject: `A spot opened up for you: ${label}`, body };
}

export function ownerCopyEmail({ form, people, lines, totalDue, comments, referral }) {
  const who = people.map((p) => `${p.name} <${p.email}>${p.young ? " (under 30)" : ""}`).join(" + ");
  const body =
    `New ${form} registration: ${who}\n\n` +
    lines.map((l) => `  • ${l.person}: ${l.label} — ${l.role || "no role"} — ${l.amount ?? "?"} DKK`).join("\n") +
    `\n\nTotal due: ${totalDue ?? "?"} DKK` +
    (referral ? `\nReferral: ${referral}` : "") +
    (comments ? `\n\nComments:\n${comments}` : "") +
    `\n`;
  return { subject: `New registration: ${people.map((p) => p.name).join(" + ")}`, body };
}

export function paymentOpenEmail(env, { name, lines, totalDue }) {
  const classLines = lines.map((l) => `  • ${l.label}${l.amount !== null ? ` — ${l.amount} DKK` : ""}`).join("\n");
  const body =
    `Hi ${name.split(" ")[0] || name},\n\n` +
    `Payment for your Salsa LA-Style classes is now open:\n\n${classLines}\n\n` +
    `Please pay ${totalDue !== null ? totalDue + " DKK" : "the amount above"} by MobilePay to Box ${env.MOBILEPAY_BOX} ` +
    `by ${env.PAY_BY_TEXT} to keep your place:\n${env.MOBILEPAY_URL}\n\n` +
    `If you have already paid, thank you — you can ignore this email.\n\n` +
    `See you soon!\nSalsa LA-Style\n`;
  return { subject: "Payment is open — Salsa LA-Style", body };
}

function parseFrom(from) {
  const m = /^(.*)<([^>]+)>\s*$/.exec(from || "");
  return m ? { name: m[1].trim(), email: m[2].trim() } : { email: (from || "").trim() };
}

const MAX_ATTEMPTS = 8; // backoff 5 min × 2^n: retries spread over ~10 hours
const MAX_AGE_DAYS = { confirmation: 14, payment_open: 21, owner_copy: 3 };

// Sends up to `limit` queued messages through Brevo's transactional API.
export async function sendQueued(env, limit = 20) {
  const db = env.DB;
  // Mail that waited too long is no longer true ("don't pay yet" in January):
  // mark it expired instead of sending it late.
  for (const [kind, days] of Object.entries(MAX_AGE_DAYS)) {
    await db.prepare(
      `UPDATE email_outbox SET attempts = ${MAX_ATTEMPTS}, last_error = 'expired: not sent within ${days} days'
       WHERE sent_at IS NULL AND attempts < ${MAX_ATTEMPTS} AND kind = ? AND created_at < datetime('now', ?)`
    ).bind(kind, `-${days} days`).run();
  }
  // Data minimisation: the text of sent mail is not kept beyond 90 days.
  await db.prepare(
    `UPDATE email_outbox SET body_text = '' WHERE sent_at IS NOT NULL AND body_text <> '' AND sent_at < datetime('now', '-90 days')`
  ).run();

  if (!env.BREVO_API_KEY) return { sent: 0, skipped: "no BREVO_API_KEY" };
  const { results } = await db.prepare(
    `SELECT email_id, to_address, subject, body_text FROM email_outbox
     WHERE sent_at IS NULL AND attempts < ${MAX_ATTEMPTS}
       AND (last_attempt_at IS NULL
            OR last_attempt_at < datetime('now', '-' || (5 * (1 << attempts)) || ' minutes'))
     ORDER BY email_id LIMIT ?`
  )
    .bind(limit)
    .all();
  let sent = 0;
  for (const m of results) {
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          sender: parseFrom(env.MAIL_FROM),
          to: [{ email: m.to_address }],
          subject: m.subject,
          textContent: m.body_text,
        }),
      });
      if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 300)}`);
      await db.prepare(`UPDATE email_outbox SET sent_at = datetime('now'), last_attempt_at = datetime('now'), attempts = attempts + 1, last_error = NULL WHERE email_id = ?`)
        .bind(m.email_id)
        .run();
      sent++;
    } catch (err) {
      await db.prepare(`UPDATE email_outbox SET attempts = attempts + 1, last_attempt_at = datetime('now'), last_error = ? WHERE email_id = ?`)
        .bind(String(err.message || err).slice(0, 500), m.email_id)
        .run();
    }
  }
  return { sent };
}
