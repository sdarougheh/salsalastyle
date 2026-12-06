// Email: queue in D1, send from the cron.
//
// A registration only ever *queues* mail, so a provider outage can never fail
// a sign-up (the rule the Apps Script's try/catch around sendConfirmationEmail
// already encoded). The cron sends whatever is queued when BREVO_API_KEY is
// set; until then mail stays queued and is visible on the admin page.

import { copenhagenToday } from "./util.js";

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

function paymentParagraph(env, totalDue) {
  const amount = totalDue !== null ? `${totalDue} DKK` : "the amount for your classes";
  const paymentOpen = copenhagenToday() >= env.PAYMENT_OPENS;
  if (paymentOpen) {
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

function roleText(role) {
  return role === "lead" ? "lead" : role === "follow" ? "follow" : role === "either" ? "either role" : null;
}

// lines: [{ label, role, amount }]
export function confirmationEmail(env, { name, lines, totalDue, pairRef = null, partnerName = null }) {
  const classLines = lines
    .map((l) => {
      const role = roleText(l.role);
      const price = l.amount !== null ? ` — ${l.amount} DKK` : "";
      return `  • ${l.label}${role ? ` (${role})` : ""}${price}`;
    })
    .join("\n");
  const pairText = pairRef
    ? `\nYou signed up together with ${partnerName}. One of you pays for both, in one payment, ` +
      `and please write ${pairRef} in the MobilePay comment.\n`
    : "";
  const body =
    `Hi ${name.split(" ")[0] || name},\n\n` +
    `Thank you for signing up with Salsa LA-Style! You are registered for:\n\n${classLines}\n` +
    pairText +
    `\n${paymentParagraph(env, totalDue)}\n\n` +
    `Classes are at Inflow Studio, Heimdalsgade 35, 2nd floor, 2200 Copenhagen.\n` +
    `Questions? Just reply to this email.\n\n` +
    `See you on the dance floor!\nSalsa LA-Style\n${env.SITE_URL}\n`;
  return { subject: "You're signed up — Salsa LA-Style", body };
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

// Sends up to `limit` queued messages through Brevo's transactional API.
export async function sendQueued(env, limit = 20) {
  if (!env.BREVO_API_KEY) return { sent: 0, skipped: "no BREVO_API_KEY" };
  const { results } = await env.DB.prepare(
    `SELECT email_id, to_address, subject, body_text FROM email_outbox
     WHERE sent_at IS NULL AND attempts < 5 ORDER BY email_id LIMIT ?`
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
      await env.DB.prepare(`UPDATE email_outbox SET sent_at = datetime('now'), attempts = attempts + 1 WHERE email_id = ?`)
        .bind(m.email_id)
        .run();
      sent++;
    } catch (err) {
      await env.DB.prepare(`UPDATE email_outbox SET attempts = attempts + 1, last_error = ? WHERE email_id = ?`)
        .bind(String(err.message || err).slice(0, 500), m.email_id)
        .run();
    }
  }
  return { sent };
}
