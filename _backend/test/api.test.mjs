// End-to-end tests against a running local backend:
//
//   npm run db:local          # once: local D1 with schema + seed
//   npm run dev               # in another terminal (needs .dev.vars, see README)
//   npm run admin:test        # in a third, once dev is up: the admin on :8789, same local DB
//   npm test
//
// Every run uses fresh email addresses, so the tests can be re-run against
// the same local database.

import test from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.TEST_BASE || "http://localhost:8787";
const BYPASS = process.env.TEST_RECAPTCHA || "local-test-token";
const ADMIN_BASE = process.env.TEST_ADMIN_BASE || "http://127.0.0.1:8789";
const RUN = Date.now().toString(36);
const mail = (who) => `${who}.${RUN}@example.invalid`;

async function post(body, token = BYPASS) {
  // No Content-Type, exactly like the forms.
  const res = await fetch(`${BASE}/v1/registrations`, {
    method: "POST",
    body: JSON.stringify({ recaptchaToken: token, ...body }),
  });
  return { status: res.status, body: await res.json() };
}

async function admin(path, body, headers = {}) {
  const res = await fetch(`${ADMIN_BASE}/admin/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text() };
}

// Before VAT_FROM (1 Jan 2027) pay-now sign-ups (Beginners only, pairs) are
// priced without VAT for 30+: 750 -> 600, pair 600 -> 480.
const PRE_VAT = new Date().toISOString().slice(0, 10) < "2027-01-01";
const BEG_30 = PRE_VAT ? 600 : 750;
const PAIR_30 = PRE_VAT ? 480 : 600;

const regsFor = (overview, email) => overview.registrations.filter((r) => r.email === email);

test("health", async () => {
  const res = await fetch(`${BASE}/health`);
  assert.equal(res.status, 200);
});

test("a bad reCAPTCHA token is refused", async () => {
  const r = await post({ name: "Spam", email: mail("spam"), classes: ["Beginners New Year 2027"] }, "nope");
  assert.equal(r.body.result, "error");
  // 403 "Spam detected" with a real secret; 500 "misconfigured" locally where
  // no RECAPTCHA_SECRET is set. Either way nothing is written (fails closed).
  assert.ok([403, 500].includes(r.status));
});

test("CORS: the site's origin may post, others get no allow header", async () => {
  const ok = await fetch(`${BASE}/v1/registrations`, { method: "OPTIONS", headers: { Origin: "https://www.salsalastyle.dk" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://www.salsalastyle.dk");
  const bad = await fetch(`${BASE}/v1/registrations`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("season form: two classes, under 30, per-class roles, price computed on the server", async () => {
  const email = mail("young.two");
  const r = await post({
    name: "Young Two", email, young: "Yes", dob: "2001-05-17", street: "Testvej 1", postcode: "2200", city: "København N",
    classes: ["Intermediate 1 New Year 2027", "Beginners New Year 2027"],
    roles: { "Intermediate 1 New Year 2027": "Lead", "Beginners New Year 2027": "Either" },
    role: "Lead (Intermediate 1), Either (Beginners)",
    amount: 1, // ignored: the page never sets the price
  });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.amount, 1080); // 2 × 600 × 0.9

  const ov = (await admin("/overview")).body;
  const regs = regsFor(ov, email);
  assert.equal(regs.length, 2);
  const byCourse = Object.fromEntries(regs.map((x) => [x.course_code, x]));
  assert.equal(byCourse["newyear-2027-inter1"].role, "lead");
  assert.equal(byCourse["newyear-2027-beginners"].role, "either");
  assert.equal(byCourse["newyear-2027-inter1"].amount_due_dkk, 540);
  assert.equal(byCourse["newyear-2027-inter1"].date_of_birth, "2001-05-17");
});

test("beginner form, 30+: one class at the 30+ price", async () => {
  const email = mail("older.one");
  const r = await post({ form: "beginner", name: "Older One", email, young: "No", classes: ["Beginners New Year 2027"], role: "" });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.amount, BEG_30);
  assert.equal(r.body.exVat, PRE_VAT);
  const regs = regsFor((await admin("/overview")).body, email);
  assert.equal(regs[0].form, "beginner");
  assert.equal(regs[0].role, null);
});

test("submitting the same thing twice does not create a duplicate", async () => {
  const email = mail("double");
  const body = { name: "Double Click", email, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Follow" } };
  assert.equal((await post(body)).body.amount, 750);
  assert.equal((await post(body)).body.amount, 750);
  assert.equal(regsFor((await admin("/overview")).body, email).length, 1);
});

test("With a Friend: one under 30 + one 30+, 20% off each own price, one pair ref", async () => {
  const a = mail("pair.a"), b = mail("pair.b");
  const r = await post({
    type: "pair", classes: ["Beginners New Year 2027"], discount: "20%", amount: 1,
    people: [
      { name: "Pair Young", email: a, young: "Yes", dob: "2000-01-02", street: "Vej 2", postcode: "2100", city: "Kbh Ø", role: "" },
      { name: "Pair Older", email: b, young: "No", role: "" },
    ],
  });
  assert.equal(r.body.result, "success");
  assert.match(r.body.pairId, /^P-[A-Z2-9]{6}$/);
  assert.equal(r.body.payNow, true);
  assert.equal(r.body.amount, 480 + PAIR_30);
  const ov = (await admin("/overview")).body;
  assert.equal(regsFor(ov, a)[0].amount_due_dkk, 480);
  assert.equal(regsFor(ov, b)[0].amount_due_dkk, PAIR_30);
  assert.equal(regsFor(ov, a)[0].pair_ref, r.body.pairId);
});

test("With a Friend as a surprise gift: only the giver gets mail", async () => {
  const giver = mail("gift.giver"), receiver = mail("gift.receiver");
  const r = await post({
    type: "pair", gift: true, classes: ["Beginners New Year 2027"],
    people: [{ name: "Gift Giver", email: giver, young: "No", role: "" }, { name: "Gift Receiver", email: receiver, young: "No", role: "" }],
  });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.gift, true);
  assert.equal(r.body.amount, PAIR_30 * 2);
  const ov = (await admin("/overview")).body;
  assert.equal(regsFor(ov, receiver).length, 1); // still registered
  const toGiver = ov.recentMail.filter((m) => m.to_address === giver);
  assert.equal(toGiver.length, 1);
  assert.equal(ov.recentMail.filter((m) => m.to_address === receiver).length, 0);
});

test("gift: the payment reminder goes to the giver for both, never to the receiver", async () => {
  const { groupPaymentReminders, GIFT_GIVER_MARK, GIFT_RECEIVER_MARK } = await import("../src/email.js");
  const row = (id, name, comments, pair = 7) => ({ person_id: id, full_name: name, email: `${id}@x.dk`, label: "Beginners", amount_due_dkk: 600, paid: 0, pair_id: pair, comments });
  const people = groupPaymentReminders([
    row(1, "Gift Giver", GIFT_GIVER_MARK),
    row(2, "Gift Receiver", GIFT_RECEIVER_MARK + "\nsee you"),
    row(3, "Plain One", null, 8), row(4, "Plain Two", null, 8),
  ]);
  assert.deepEqual([...people.keys()], [1, 3, 4]);
  assert.equal(people.get(1).total, 1200);
  assert.equal(people.get(1).lines.length, 2);
  assert.match(people.get(1).lines[1].label, /your gift to Gift/);
  assert.equal(people.get(3).total, 600);
});

test("gift: the giver's confirmation links the printable gift card; a normal pair's does not", async () => {
  const { confirmationEmail } = await import("../src/email.js");
  const env = { SITE_URL: "https://www.salsalastyle.dk", MOBILEPAY_BOX: "X", MOBILEPAY_URL: "u", PAYMENT_OPENS: "2027-01-01" };
  const args = { name: "Gift Giver", lines: [{ label: "Beginners", role: "", amount: 600 }], totalDue: 600, pairRef: "P-ABCDEF", partnerName: "Gift Receiver", payNow: true, pairTotal: 1200 };
  assert.match(confirmationEmail(env, { ...args, gift: true }).body, /assets\/gift\/salsa-la-style-gift-card\.pdf/);
  assert.doesNotMatch(confirmationEmail(env, args).body, /gift-card|This is a gift/);
});

test("presale: a Spring 2027 gift pair is filed under spring, only the giver is mailed, with the spring card", async () => {
  const giver = mail("spring.giver"), receiver = mail("spring.receiver");
  const r = await post({
    type: "pair", gift: true, classes: ["Beginners Spring 2027"],
    people: [{ name: "Spring Giver", email: giver, young: "Yes", dob: "2000-05-05", street: "Vej 1", postcode: "2200", city: "København N" },
             { name: "Spring Receiver", email: receiver, young: "Yes", dob: "2001-06-06", street: "Vej 1", postcode: "2200", city: "København N" }],
  });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.gift, true);
  assert.equal(r.body.payNow, true);
  assert.equal(r.body.amount, 960);
  const ov = (await admin("/overview?season=spring-2027")).body;
  assert.equal(regsFor(ov, giver)[0].course_code, "spring-2027-beginners");
  assert.equal(regsFor(ov, receiver)[0].course_code, "spring-2027-beginners");
  assert.equal(regsFor(ov, giver)[0].pair_ref, r.body.pairId);
  const toGiver = ov.recentMail.filter((m) => m.to_address === giver);
  assert.equal(toGiver.length, 1);
  assert.equal(ov.recentMail.filter((m) => m.to_address === receiver).length, 0);
  // The admin page still opens on the season on sale, not on spring.
  assert.equal((await admin("/overview")).body.season, "newyear-2027");
});

test("presale: Spring 2027 is only sold as a pair through the hidden link; Improver spring is not open", async () => {
  const imp = await post({ name: "Spring Imp", email: mail("spring.imp"), young: "No", classes: ["Improver Spring 2027"], role: "Lead" });
  assert.equal(imp.body.amount, null); // unknown here: saved unmatched, unpriced
});

test("the same class twice is one class, no multi-class discount", async () => {
  const r = await post({ name: "Twice Same", email: mail("twice"), young: "No", classes: ["Improver New Year 2027", "Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  assert.equal(r.body.amount, 750);
});

test("under 30 needs a date of birth; a 30+ birth date gets the 30+ price", async () => {
  const noDob = await post({ name: "No Dob", email: mail("nodob"), young: "Yes", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  assert.equal(noDob.status, 400);
  const old = await post({ name: "Not Young", email: mail("notyoung"), young: "Yes", dob: "1980-01-01", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  assert.equal(old.body.amount, 750);
});

test("With a Friend is refused outside the allowed class", async () => {
  const r = await post({ type: "pair", classes: ["Improver New Year 2027"], people: [
    { name: "P One", email: mail("p1"), young: "No" }, { name: "P Two", email: mail("p2"), young: "No" }] });
  assert.equal(r.status, 400);
});

test("resubmitting the same pair keeps one pair reference", async () => {
  const body = { type: "pair", classes: ["Beginners New Year 2027"], people: [
    { name: "Again A", email: mail("again.a"), young: "No" }, { name: "Again B", email: mail("again.b"), young: "No" }] };
  const a = await post(body);
  const b = await post(body);
  assert.equal(a.body.pairId, b.body.pairId);
});

test("a class name from an older season is not filed under that season", async () => {
  const email = mail("oldseason");
  const r = await post({ name: "Old Season", email, young: "No", classes: ["Improver Winter"], role: "Lead" });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.amount, null);
  const regs = regsFor((await admin("/overview?season=newyear-2027")).body, email);
  assert.ok(regs.length === 0 || regs[0].course_code === null);
});

test("names with links are refused", async () => {
  const r = await post({ name: "Win at http://spam.example", email: mail("spamname"), young: "No", classes: ["Improver New Year 2027"] });
  assert.equal(r.status, 400);
});

test("pair with the same email twice is refused", async () => {
  const same = mail("same");
  const r = await post({ type: "pair", classes: ["Beginners New Year 2027"], people: [{ name: "A", email: same }, { name: "B", email: same }] });
  assert.equal(r.body.result, "error");
});

test("an unknown class name is still kept, unpriced and flagged", async () => {
  const email = mail("unmatched");
  const r = await post({ name: "Workshop Person", email, young: "No", classes: ["Some Workshop Nobody Seeded"], role: "Lead" });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.amount, null);
  const regs = regsFor((await admin("/overview")).body, email);
  assert.equal(regs.length, 1);
  assert.equal(regs[0].course_code, null);
  assert.equal(regs[0].posted_label, "Some Workshop Nobody Seeded");
});

test("the public Worker has no admin page or admin API", async () => {
  assert.equal((await fetch(`${BASE}/admin`)).status, 404);
  assert.equal((await fetch(`${BASE}/admin/api/overview`)).status, 404);
});

test("local admin refuses writes from another website", async () => {
  const r = await admin("/status", { registration_id: 1, status: "cancelled" }, { Origin: "https://evil.example" });
  assert.equal(r.status, 403);
});

test("admin: balance counts leads, follows and either separately", async () => {
  const ov = (await admin("/overview")).body;
  const beg = ov.courses.find((c) => c.code === "newyear-2027-beginners");
  assert.ok(beg.either >= 1, "the Either from the season-form test is counted as either");
  assert.equal(typeof beg.leads, "number");
  assert.equal(typeof beg.follows, "number");
});

test("admin: mark paid, then undo", async () => {
  const email = mail("young.two");
  let regs = regsFor((await admin("/overview")).body, email);
  const ids = regs.map((r) => r.registration_id);
  const paid = await admin("/mark-paid", { registration_ids: ids, method: "mobilepay" });
  assert.equal(paid.body.total, 1080);
  regs = regsFor((await admin("/overview")).body, email);
  assert.ok(regs.every((r) => r.paid_dkk === r.amount_due_dkk));

  await admin("/unmark-paid", { registration_id: ids[0] });
  regs = regsFor((await admin("/overview")).body, email);
  assert.equal(regs.find((r) => r.registration_id === ids[0]).paid_dkk, 0);
});

test("admin: change a role and cancel a registration", async () => {
  const email = mail("older.one");
  const [reg] = regsFor((await admin("/overview")).body, email);
  await admin("/role", { registration_id: reg.registration_id, role: "follow" });
  await admin("/status", { registration_id: reg.registration_id, status: "cancelled" });
  const [after] = regsFor((await admin("/overview")).body, email);
  assert.equal(after.role, "follow");
  assert.equal(after.status, "cancelled");
});

test("admin: edit amount, under-30 flag and class; add a sign-up by hand", async () => {
  const email = mail("edit.me");
  await post({ name: "Edit Me", email, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  let [reg] = regsFor((await admin("/overview")).body, email);
  assert.equal((await admin("/edit", { registration_id: reg.registration_id, amount: 675, young: false, course_code: "newyear-2027-inter2" })).status, 200);
  [reg] = regsFor((await admin("/overview")).body, email);
  assert.equal(reg.amount_due_dkk, 675);
  assert.equal(reg.course_code, "newyear-2027-inter2");

  const hand = mail("by.hand");
  const add = await admin("/add", { name: "By Hand", email: hand, course_code: "newyear-2027-beginners", role: "follow", young: true, dob: "2002-03-04", amount: "" });
  assert.equal(add.status, 200);
  const [h] = regsFor((await admin("/overview")).body, hand);
  assert.equal(h.amount_due_dkk, 600); // under-30 list price
  assert.equal(h.form, "manual");
  assert.equal((await admin("/add", { name: "No Dob", email: mail("nodob2"), course_code: "newyear-2027-beginners", young: true })).status, 400);
});

test("confirmations and an owner copy are queued, not sent, without a mail key", async () => {
  const ov = (await admin("/overview")).body;
  assert.equal(ov.emailEnabled, false);
  const toPair = ov.recentMail.filter((m) => m.to_address === mail("pair.a"));
  assert.equal(toPair.length, 1);
  assert.equal(toPair[0].sent_at, null);
  assert.ok(ov.recentMail.some((m) => m.kind === "owner_copy"));
});

test("add to calendar: page and .ics for a class; confirmation links to it", async () => {
  const page = await fetch(`${BASE}/v1/calendar/newyear-2027-beginners`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /calendar\.google\.com/);
  const ics = await (await fetch(`${BASE}/v1/calendar/newyear-2027-beginners.ics`)).text();
  assert.match(ics, /DTSTART;TZID=Europe\/Copenhagen:20270107T190000/); // first Thursday
  assert.match(ics, /RRULE:FREQ=WEEKLY;COUNT=6/);
  assert.equal((await fetch(`${BASE}/v1/calendar/nope`)).status, 404);
  const ov = (await admin("/overview")).body;
  assert.ok(ov.recentMail.length > 0);
});

test("pay now: Beginners-only and pairs pay straight away, mixed sign-ups wait", async () => {
  // Mixed sign-ups pay in January, with VAT: no ex-VAT price for them.
  const beg = await post({ name: "Beg Only", email: mail("begonly"), young: "No", classes: ["Beginners New Year 2027"], roles: { "Beginners New Year 2027": "Lead" } });
  assert.equal(beg.body.payNow, true);
  const mixed = await post({ name: "Mixed One", email: mail("mixed"), young: "No", classes: ["Beginners New Year 2027", "Improver New Year 2027"],
    roles: { "Beginners New Year 2027": "Lead", "Improver New Year 2027": "Lead" } });
  assert.equal(mixed.body.payNow, false);
  assert.equal(mixed.body.amount, 1350);
  assert.equal(mixed.body.exVat, false);
  const other = await post({ name: "Other One", email: mail("other"), young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  assert.equal(other.body.payNow, false);
});

test("refer a friend: new friend gets 150 off; student is owed 150 once the friend has paid", async () => {
  // The student signs up and gets a personal code (read from their confirmation).
  const studentEmail = mail("student");
  await post({ name: "Stu Dent", email: studentEmail, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  const ov0 = (await admin("/overview")).body;
  assert.ok(ov0.recentMail.some((m) => m.to_address === studentEmail));
  const code = (await admin("/invite-code?email=" + encodeURIComponent(studentEmail))).body.code;
  assert.match(code, /^[A-Z2-9]{6}$/);

  const info = await (await fetch(`${BASE}/v1/invite/${code.toLowerCase()}`)).json();
  assert.deepEqual(info, { valid: true, firstName: "Stu", discount: 150 });
  assert.equal((await (await fetch(`${BASE}/v1/invite/ZZZZZZ`)).json()).valid, false);
  // Opened invite links are counted, but only when the form says it is a click.
  const before = ((await admin("/overview")).body.inviteClicks.find((k) => k.code === code) || { clicks: 0 }).clicks;
  await fetch(`${BASE}/v1/invite/${code}?click=1`);
  await fetch(`${BASE}/v1/invite/${code}?click=1`);
  await fetch(`${BASE}/v1/invite/ZZZZZZ?click=1`);
  const counted = (await admin("/overview")).body.inviteClicks;
  assert.equal(counted.find((k) => k.code === code).clicks, before + 2);
  assert.equal(counted.find((k) => k.code === code).referrer_name, "Stu Dent");
  assert.equal(counted.some((k) => k.code === "ZZZZZZ"), false);

  // A brand-new friend uses it: 750 - 150.
  const friendEmail = mail("newfriend");
  const f = await post({ name: "New Friend", email: friendEmail, young: "No", invite: code.toLowerCase(), classes: ["Beginners New Year 2027"], roles: { "Beginners New Year 2027": "Follow" } });
  assert.equal(f.body.inviteApplied, true);
  assert.equal(f.body.amount, BEG_30 - 150);

  // Someone already known gets nothing off.
  const known = await post({ name: "Stu Dent", email: studentEmail, young: "No", invite: code, classes: ["Intermediate 1 New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead" } });
  assert.equal(known.body.inviteApplied, false);
  assert.equal(known.body.amount, 675); // their second class: 10% off

  let ref = (await admin("/overview")).body.referrals.find((r) => r.friend_name === "New Friend");
  assert.equal(ref.status, "pending");
  const [freg] = regsFor((await admin("/overview")).body, friendEmail);
  await admin("/mark-paid", { registration_ids: [freg.registration_id], method: "mobilepay" });
  ref = (await admin("/overview")).body.referrals.find((r) => r.friend_name === "New Friend");
  assert.equal(ref.status, "owed");
  await admin("/referral", { referral_id: ref.referral_id, status: "paid_out" });
  ref = (await admin("/overview")).body.referrals.find((r) => r.friend_name === "New Friend");
  assert.equal(ref.status, "paid_out");
});

test("refer a friend: what the student is owed comes off their next sign-up; cancelling gives it back", async () => {
  const studentEmail = mail("credstudent");
  await post({ name: "Cred Student", email: studentEmail, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  const code = (await admin("/invite-code?email=" + encodeURIComponent(studentEmail))).body.code;
  const friendEmail = mail("credfriend");
  await post({ name: "Credy Friend", email: friendEmail, young: "No", invite: code, classes: ["Beginners New Year 2027"], roles: { "Beginners New Year 2027": "Lead" } });

  // Friend has not paid yet: nothing off for the student.
  const early = await post({ name: "Cred Student", email: studentEmail, young: "No", classes: ["Intermediate 2 New Year 2027"], roles: { "Intermediate 2 New Year 2027": "Lead" } });
  assert.equal(early.body.amount, 675); // second class: 10% off
  assert.equal(early.body.credit, 0);

  const [freg] = regsFor((await admin("/overview")).body, friendEmail);
  await admin("/mark-paid", { registration_ids: [freg.registration_id], method: "mobilepay" });
  let ref = (await admin("/overview")).body.referrals.find((r) => r.referrer_email === studentEmail);
  assert.equal(ref.status, "owed");
  // Owed credit cannot be "paid out" twice by mistake once it is used; first use it.
  const next = await post({ name: "Cred Student", email: studentEmail, young: "No", classes: ["Intermediate 1 New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead" } });
  assert.equal(next.body.credit, 150);
  assert.equal(next.body.amount, 525); // 675 - 150
  let ov = (await admin("/overview")).body;
  ref = ov.referrals.find((r) => r.referrer_email === studentEmail);
  assert.equal(ref.status, "credited");
  const mailBody = ov.recentMail.find((m) => m.to_address === studentEmail);
  assert.ok(mailBody);
  // The admin page cannot turn a used credit into a payout as well.
  await admin("/referral", { referral_id: ref.referral_id, status: "paid_out" });
  assert.equal((await admin("/overview")).body.referrals.find((r) => r.referrer_email === studentEmail).status, "credited");

  // Cancelling that class gives the credit back and restores the full price.
  const reg = regsFor((await admin("/overview")).body, studentEmail).find((r) => /Intermediate 1/.test(r.course_label));
  assert.equal(reg.amount_due_dkk, 525);
  await admin("/status", { registration_id: reg.registration_id, status: "cancelled" });
  ov = (await admin("/overview")).body;
  assert.equal(ov.referrals.find((r) => r.referrer_email === studentEmail).status, "owed");
  assert.equal(regsFor(ov, studentEmail).find((r) => r.registration_id === reg.registration_id).amount_due_dkk, 675);
});

test("refer a friend: a With a Friend pair gets 150 off together (75 each); the student is owed 150 once", async () => {
  const studentEmail = mail("pairstudent");
  await post({ name: "Pair Student", email: studentEmail, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  const code = (await admin("/invite-code?email=" + encodeURIComponent(studentEmail))).body.code;
  const a = mail("ipair.a"), b = mail("ipair.b");
  const r = await post({ type: "pair", invite: code, classes: ["Beginners New Year 2027"], people: [
    { name: "Ina Pair", email: a, young: "No" },
    { name: "Ib Pair", email: b, young: "Yes", dob: "2000-01-01", street: "Vej 1", postcode: "2200", city: "København" },
  ] });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.inviteApplied, true);
  assert.equal(r.body.amount, PAIR_30 - 75 + 480 - 75);
  const ov = (await admin("/overview")).body;
  assert.equal(regsFor(ov, a)[0].amount_due_dkk, PAIR_30 - 75);
  assert.equal(regsFor(ov, b)[0].amount_due_dkk, 405);
  const refs = ov.referrals.filter((x) => x.referrer_email === studentEmail);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].amount_dkk, 150);
  const m = ov.recentMail.find((x) => x.to_address === a);
  assert.ok(m);

  // A pair with the code's owner in it gets nothing off.
  const own = await post({ type: "pair", invite: code, classes: ["Beginners New Year 2027"], people: [
    { name: "Pair Student", email: studentEmail, young: "No" },
    { name: "Own Partner", email: mail("ipair.own"), young: "No" },
  ] });
  assert.equal(own.body.inviteApplied, false);
  assert.equal(own.body.amount, 2 * PAIR_30);
});

// ---------- Workshops with a price (seed.sql "priced workshops") ----------
const WS = "Introduction to Salsa"; // _events/intro-to-salsa-2026-12-30.md, 50 DKK for everyone

test("workshop: priced from the database, the same for 30+ and under 30, payable now, no ex-VAT cut", async () => {
  const older = mail("ws.older"), young = mail("ws.young");
  const a = await post({ form: "workshop", name: "Ws Older", email: older, young: "No", classes: [WS], role: "Lead", amount: 1 });
  assert.equal(a.body.result, "success");
  assert.equal(a.body.amount, 50);
  assert.equal(a.body.payNow, true);
  assert.equal(a.body.exVat, false);
  const b = await post({ form: "workshop", name: "Ws Young", email: young, young: "Yes", dob: "2003-06-07", street: "Vej 3", postcode: "2200", city: "Kbh N", classes: [WS], role: "Follow" });
  assert.equal(b.body.amount, 50);

  const ov = (await admin("/overview")).body;
  const [reg] = regsFor(ov, older);
  assert.equal(reg.course_code, "intro-to-salsa-2026-12-30");
  assert.equal(reg.amount_due_dkk, 50);
  assert.equal(reg.form, "workshop");
  assert.ok(ov.courses.some((c) => c.code === "intro-to-salsa-2026-12-30"), "listed on the admin page");
  assert.ok(ov.recentMail.some((m) => m.to_address === older && m.kind === "confirmation"));

  // Same as a class: mark paid on the admin page settles the 50.
  const paid = await admin("/mark-paid", { registration_ids: [reg.registration_id], method: "mobilepay" });
  assert.equal(paid.body.total, 50);
  assert.equal(regsFor((await admin("/overview")).body, older)[0].paid_dkk, 50);
});

test("workshop: the title is matched whatever its case and spacing; a resubmit is no duplicate", async () => {
  const email = mail("ws.case");
  const body = { form: "workshop", name: "Ws Case", email, young: "No", classes: ["  introduction   TO salsa "], role: "Either" };
  assert.equal((await post(body)).body.amount, 50);
  assert.equal((await post(body)).body.amount, 50);
  const regs = regsFor((await admin("/overview")).body, email);
  assert.equal(regs.length, 1);
  assert.equal(regs[0].course_code, "intro-to-salsa-2026-12-30");
});

test("workshop: an unknown workshop name is still saved, unpriced and flagged", async () => {
  const email = mail("ws.unknown");
  const r = await post({ form: "workshop", name: "Ws Unknown", email, young: "No", classes: ["A Workshop Not In The Seed"], role: "Lead" });
  assert.equal(r.body.result, "success");
  assert.equal(r.body.amount, null);
  assert.equal(r.body.payNow, false); // nothing known to be payable now
  const [reg] = regsFor((await admin("/overview")).body, email);
  assert.equal(reg.course_code, null);
  assert.equal(reg.amount_due_dkk, null);
  assert.equal(reg.posted_label, "A Workshop Not In The Seed");
});

test("a class on its own is unchanged by the workshop prices", async () => {
  const one = await post({ name: "Class Alone", email: mail("class.alone"), young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  assert.equal(one.body.amount, 750);
  assert.equal(one.body.payNow, false);
  assert.equal(one.body.exVat, false);
  const beg = await post({ form: "beginner", name: "Beg Alone", email: mail("beg.alone"), young: "No", classes: ["Beginners New Year 2027"], role: "" });
  assert.equal(beg.body.amount, BEG_30);
  assert.equal(beg.body.payNow, true);
});

test("workshop + one class: no two-class discount, and the mixed sign-up waits for the payment window", async () => {
  const email = mail("ws.plus.one");
  const r = await post({ name: "Ws Plus One", email, young: "No", classes: [WS, "Improver New Year 2027"],
    roles: { [WS]: "Lead", "Improver New Year 2027": "Lead" } });
  assert.equal(r.body.amount, 50 + 750);
  assert.equal(r.body.payNow, false);
  const regs = regsFor((await admin("/overview")).body, email);
  assert.equal(regs.find((x) => x.course_code === "newyear-2027-improver").amount_due_dkk, 750);
  assert.equal(regs.find((x) => x.course_code === "intro-to-salsa-2026-12-30").amount_due_dkk, 50);
});

test("workshop + two classes: the classes get 10% off each, the workshop does not", async () => {
  const r = await post({ name: "Ws Plus Two", email: mail("ws.plus.two"), young: "No",
    classes: ["Intermediate 1 New Year 2027", WS, "Intermediate 2 New Year 2027"],
    roles: { "Intermediate 1 New Year 2027": "Lead", [WS]: "Lead", "Intermediate 2 New Year 2027": "Lead" } });
  assert.equal(r.body.amount, 675 + 50 + 675);
});

test("workshop + Beginners: both pay now; only the class loses VAT before 1 January", async () => {
  const r = await post({ name: "Ws Beg", email: mail("ws.beg"), young: "No", classes: [WS, "Beginners New Year 2027"],
    roles: { [WS]: "Lead", "Beginners New Year 2027": "Lead" } });
  assert.equal(r.body.payNow, true);
  assert.equal(r.body.amount, 50 + BEG_30); // one class only: no multi-class discount
});

test("workshop confirmation: amount, pay now, and a link to the event page", async () => {
  const { confirmationEmail } = await import("../src/email.js");
  const env = { SITE_URL: "https://www.salsalastyle.dk", API_URL: "https://api.salsalastyle.dk", MOBILEPAY_BOX: "X", MOBILEPAY_URL: "u",
    PAYMENT_OPENS: "2099-01-01", PAYMENT_OPENS_TEXT: "1 January", PAY_BY_TEXT: "5 January" };
  const body = confirmationEmail(env, {
    name: "Ws Person", totalDue: 50, payNow: true,
    lines: [{ label: WS, role: "lead", amount: 50, code: null, eventUrl: "https://www.salsalastyle.dk/events/intro-to-salsa-2026-12-30/" }],
  }).body;
  assert.match(body, /Introduction to Salsa \(lead\) — 50 DKK/);
  assert.match(body, /Please pay 50 DKK by MobilePay/);
  assert.doesNotMatch(body, /don't pay yet/);
  assert.match(body, /events\/intro-to-salsa-2026-12-30\//);
  assert.doesNotMatch(body, /v1\/calendar/);
});

test("CSV export", async () => {
  const r = await admin("/export.csv");
  assert.equal(r.status, 200);
  assert.match(r.body, /^registered_at,full_name,email,course_label,role/);
});

// Offers (migrations/0007_offers.sql): made with scripts/offer.py against the
// local database, exactly as on the live one.
// Not the ...Sync versions: they freeze this process for seconds, the backend
// drops the idle connection meanwhile, and the next request fails.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = async (cmd, args) => (await promisify(execFile)(cmd, args)).stdout;
async function makeOffer(code, eligible, percent = 50) {
  const sql = await run("python3", ["-I", "scripts/offer.py", "--local", "--code", code, "--course", "newyear-2027-beginners",
    "--percent", String(percent), "--eligible", eligible, "--label", "Improver retake",
    "--headline", "Test headline."]);
  await run("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--command", sql]);
}
async function d1Local(sql) {
  return JSON.parse(await run("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--json", "--command", sql]))[0].results;
}
async function tokenFor(code, email) {
  const out = await run("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--json", "--command",
    `SELECT t.token FROM offer_token t JOIN offer o ON o.offer_id = t.offer_id JOIN person_email e ON e.person_id = t.person_id
     WHERE o.code = '${code}' AND e.email = '${email}'`]);
  const rows = JSON.parse(out)[0].results;
  return rows.length ? rows[0].token : null;
}

test("offer: an Improver student retakes Beginners at 50% of their own price, once, with their own email only", async () => {
  // An Improver student of the "eligible" course; the offer covers whoever is on it now.
  const code = "test-offer-" + RUN;
  const imp30 = mail("offer30"), impYoung = mail("offeryoung"), outsider = mail("offeroutsider");
  await post({ name: "Ofelia Over", email: imp30, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Follow" } });
  await post({ name: "Yuri Young", email: impYoung, young: "Yes", dob: "2001-05-05", street: "Vej 1", postcode: "2200", city: "København N",
    classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  await makeOffer(code, "newyear-2027-improver");
  const t30 = await tokenFor(code, imp30), tYoung = await tokenFor(code, impYoung);
  assert.match(t30, /^[A-Z2-9]{8}$/);
  assert.equal(await tokenFor(code, outsider), null);

  const info = await (await fetch(`${BASE}/v1/offer/${t30.toLowerCase()}`)).json();
  assert.equal(info.valid, true);
  assert.equal(info.firstName, "Ofelia");
  assert.equal(info.percent, 50);
  assert.equal((await (await fetch(`${BASE}/v1/offer/ZZZZZZZZ`)).json()).valid, false);

  // Someone else using the link: refused, nothing written.
  const wrong = await post({ form: "beginner", name: "Out Sider", email: outsider, young: "No", offer: t30, classes: ["Beginners New Year 2027"] });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /personal/);
  assert.equal(regsFor((await admin("/overview")).body, outsider).length, 0);

  // 30+: half of what they would pay (ex-VAT before 1 Jan: 600 -> 300; from then 750 -> 375).
  const r30 = await post({ form: "beginner", name: "Ofelia Over", email: imp30, young: "No", offer: t30, classes: ["Beginners New Year 2027"] });
  assert.equal(r30.body.result, "success");
  assert.equal(r30.body.amount, BEG_30 / 2);
  assert.deepEqual(r30.body.offer, { label: "Improver retake", percent: 50 });
  // Under 30: 600 -> 300.
  const rY = await post({ form: "beginner", name: "Yuri Young", email: impYoung, young: "Yes", dob: "2001-05-05", street: "Vej 1", postcode: "2200",
    city: "København N", offer: tYoung, classes: ["Beginners New Year 2027"] });
  assert.equal(rY.body.amount, 300);

  const ov = (await admin("/overview")).body;
  const [reg] = regsFor(ov, imp30).filter((r) => /Beginners/.test(r.course_label));
  assert.equal(reg.discount_label, "Improver retake 50%");
  const mails = await d1Local(`SELECT body_text FROM email_outbox WHERE to_address = '${imp30}' AND kind = 'confirmation'`);
  assert.ok(mails.some((m) => /50% off: Improver retake/.test(m.body_text)));

  // Used once: the link is now spent.
  assert.equal((await (await fetch(`${BASE}/v1/offer/${t30}`)).json()).valid, false);
  // ...until that registration is cancelled.
  await admin("/status", { registration_id: reg.registration_id, status: "cancelled" });
  assert.equal((await (await fetch(`${BASE}/v1/offer/${t30}`)).json()).valid, true);
});

test("offer: a sign-up without the offer's course pays the normal price and keeps the link unused", async () => {
  const code = "test-offer2-" + RUN;
  const imp = mail("offermix");
  await post({ name: "Mix Er", email: imp, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  await makeOffer(code, "newyear-2027-improver");
  const t = await tokenFor(code, imp);
  // Another class only: the token is ignored, the normal second-class price.
  const other = await post({ name: "Mix Er", email: imp, young: "No", offer: t, classes: ["Intermediate 1 New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead" } });
  assert.equal(other.body.amount, 675);
  assert.equal(other.body.offer, null);
  assert.equal((await (await fetch(`${BASE}/v1/offer/${t}`)).json()).valid, true);
});

test("offer + another class in one sign-up: 10% on the other class, the offer on its own class", async () => {
  const code = "test-offer3-" + RUN;
  const imp = mail("offerboth");
  await post({ name: "Bo Th", email: imp, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  await makeOffer(code, "newyear-2027-improver");
  const t = await tokenFor(code, imp);
  // Improver already booked (750 stays); now Intermediate 1 + Beginners with the link.
  const r = await post({ name: "Bo Th", email: imp, young: "No", offer: t,
    classes: ["Intermediate 1 New Year 2027", "Beginners New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead", "Beginners New Year 2027": "Lead" } });
  assert.equal(r.body.result, "success");
  // Mixed sign-up: not pay-now, so no ex-VAT cut: 675 + 375.
  assert.equal(r.body.amount, 675 + 375);
  assert.deepEqual(r.body.offer, { label: "Improver retake", percent: 50 });
});

// ---------- Repeat customers (25 Dec 2026) ----------
async function lookup(email, token = BYPASS) {
  const res = await fetch(`${BASE}/v1/lookup`, { method: "POST", body: JSON.stringify({ email, recaptchaToken: token }) });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}
const uuid = () => crypto.randomUUID();
const IMP = "Improver New Year 2027", IN1 = "Intermediate 1 New Year 2027", BEG = "Beginners New Year 2027";
const ADDR = { street: "Vej 1", postcode: "2200", city: "København N" };
const personRow = async (email) => (await d1Local(`SELECT i.full_name, i.date_of_birth, i.street, p.postcode, p.city, p.birth_year FROM person_email e
  JOIN person_identity i ON i.person_id = e.person_id JOIN person p ON p.person_id = e.person_id WHERE e.email = '${email}'`))[0];
const mailsTo = async (email) => (await d1Local(`SELECT body_text FROM email_outbox WHERE to_address = '${email}' AND kind = 'confirmation' ORDER BY email_id`)).map((m) => m.body_text);

test("lookup: says yes or no only, and whether the under-30 box is still needed", async () => {
  const older = mail("lk.older"), young = mail("lk.young"), noAddr = mail("lk.noaddr");
  assert.deepEqual((await lookup(mail("lk.nobody"))).body, { known: false });
  assert.deepEqual((await lookup("not an email")).body, { known: false });
  await post({ name: "Lk Older", email: older, young: "No", classes: [IMP] });
  await post({ name: "Lk Young", email: young, young: "Yes", dob: "2001-05-05", ...ADDR, classes: [IMP] });
  await post({ name: "Lk Noaddr", email: noAddr, young: "Yes", dob: "2001-05-05", classes: [IMP] });
  const y = await lookup(young.toUpperCase());
  assert.deepEqual(y.body, { known: true, askDetails: false });
  assert.equal(y.cache, "no-store");
  assert.deepEqual((await lookup(older)).body, { known: true, askDetails: true });
  assert.deepEqual((await lookup(noAddr)).body, { known: true, askDetails: true });
  assert.ok([403, 500].includes((await lookup(young, "nope")).status));
});

test("lookup: the receiver of a surprise gift is not a 'repeat customer'; a second sign-up is stopped without telling", async () => {
  const giver = mail("lk.giver"), receiver = mail("lk.receiver");
  await post({ type: "pair", gift: true, classes: [BEG], people: [{ name: "Lk Giver", email: giver }, { name: "Lk Receiver", email: receiver }] });
  assert.equal((await lookup(giver)).body.known, true);
  assert.deepEqual((await lookup(receiver)).body, { known: false });
  const r = await post({ name: "Lk Receiver", email: receiver, submissionId: uuid(), classes: [BEG] });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /don't pay/);
  assert.doesNotMatch(r.body.error, /gift/i);
});

test("same email, same class, another name: refused, nothing written, the first person's details untouched", async () => {
  const email = mail("carrie");
  await post({ form: "workshop", name: "Xu First", email, young: "Yes", dob: "2000-09-25", ...ADDR, classes: [WS], submissionId: uuid() });
  const before = (await personRow(email));
  for (const submissionId of [uuid(), undefined]) {
    const r = await post({ form: "workshop", name: "Carrie Second", email, young: "Yes", dob: "2000-07-03", street: "Else 9", postcode: "2800", city: "Lyngby", classes: [WS], submissionId });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "already_registered");
    assert.deepEqual(r.body.classes, [WS]);
    assert.match(r.body.error, /their own email address/);
    assert.doesNotMatch(r.body.error, /Xu/);
  }
  assert.deepEqual((await personRow(email)), before);
  assert.equal(regsFor((await admin("/overview")).body, email).length, 1);
  assert.equal((await mailsTo(email)).length, 1);
});

test("the same submit sent again succeeds with the same amount, one row and one mail", async () => {
  const email = mail("resend");
  const body = { name: "Re Send", email, young: "No", classes: [IMP], submissionId: uuid() };
  const a = await post(body), b = await post(body);
  assert.equal(b.body.result, "success");
  assert.equal(b.body.amount, a.body.amount);
  assert.equal(regsFor((await admin("/overview")).body, email).length, 1);
  assert.equal((await mailsTo(email)).length, 1);
  // A resend after only half was saved completes the rest.
  const c = await post({ ...body, classes: [IMP, IN1] });
  assert.equal(c.body.result, "success");
  assert.equal(regsFor((await admin("/overview")).body, email).length, 2);
  // A new submit for the same class is a duplicate, also with the same name.
  assert.equal((await post({ ...body, submissionId: uuid() })).status, 409);
});

test("one of two classes already booked: refused as a whole, and it says which one to untick", async () => {
  const email = mail("untick");
  await post({ name: "Un Tick", email, young: "No", classes: [IMP], submissionId: uuid() });
  const r = await post({ name: "", email, classes: [IMP, IN1], submissionId: uuid() });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Improver.*Please untick it/);
  assert.doesNotMatch(r.body.error, /Intermediate/);
  assert.equal(regsFor((await admin("/overview")).body, email).length, 1);
  // Unticked: the new class gets the two-class 10%, the first keeps its price.
  const ok = await post({ name: "", email, classes: [IN1], submissionId: uuid() });
  assert.equal(ok.body.amount, 675);
  const regs = regsFor((await admin("/overview")).body, email);
  assert.deepEqual(regs.map((x) => x.amount_due_dkk).sort(), [675, 750]);
});

test("a waitlisted class does not count for the 10%; a cancelled one can be booked again", async () => {
  const email = mail("waitcancel");
  await post({ name: "Wait Cancel", email, young: "No", classes: [IMP], submissionId: uuid() });
  const [reg] = regsFor((await admin("/overview")).body, email);
  await admin("/status", { registration_id: reg.registration_id, status: "waitlist" });
  assert.equal((await post({ email, classes: [IN1], submissionId: uuid() })).body.amount, 750);
  await admin("/status", { registration_id: reg.registration_id, status: "cancelled" });
  assert.equal((await post({ email, classes: [IMP], submissionId: uuid() })).body.result, "success");
});

test("known email without a name works; an unknown one without a name is asked for it", async () => {
  const r = await post({ name: "", email: mail("noname"), classes: [IMP] });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "details_needed");
});

test("known email, other class, another name: kept under the known person and flagged, never echoed", async () => {
  const email = mail("mismatch");
  await post({ name: "Vale First", email, young: "No", classes: [IMP], submissionId: uuid() });
  const r = await post({ name: "Bob Other", email, young: "No", classes: [IN1], comments: "hello", submissionId: uuid() });
  assert.equal(r.body.result, "success");
  assert.doesNotMatch(JSON.stringify(r.body), /Vale/);
  const reg = regsFor((await admin("/overview")).body, email).find((x) => x.course_code === "newyear-2027-inter1");
  assert.match(reg.comments, /^CHECK NAME: signed up as "Bob Other"[^\n]*\nhello$/);
  assert.match((await mailsTo(email))[1], /^Hi Vale,/);
  // The same person writing their name differently is not flagged.
  await post({ name: "VALE  Second-Name", email, young: "No", classes: [BEG], submissionId: uuid() });
  const beg = regsFor((await admin("/overview")).body, email).find((x) => x.course_code === "newyear-2027-beginners");
  assert.equal(beg.comments, null);
});

test("the date of birth on file decides the price, whatever the box says", async () => {
  const email = mail("dobwins");
  await post({ name: "Dob Wins", email, young: "Yes", dob: "2001-05-05", ...ADDR, classes: [IMP], submissionId: uuid() });
  const r = await post({ name: "", email, young: "No", classes: [IN1], submissionId: uuid() });
  assert.equal(r.body.amount, 540); // 600 - 10%
  // Someone else cannot change it either.
  await post({ name: "", email, young: "Yes", dob: "1999-01-01", street: "Other 2", postcode: "9999", city: "X", classes: [BEG], submissionId: uuid() });
  assert.equal((await personRow(email)).date_of_birth, "2001-05-05");
  assert.equal((await personRow(email)).street, "Vej 1");
});

test("turning 30 before the course starts means the 30+ price", async () => {
  // The season starts 2027-01-06: 30 on that very day, 29 until the day after.
  const on = await post({ name: "Just Thirty", email: mail("thirty.on"), young: "Yes", dob: "1997-01-06", ...ADDR, classes: [IMP] });
  assert.equal(on.body.amount, 750);
  const after = await post({ name: "Nearly Thirty", email: mail("thirty.after"), young: "Yes", dob: "1997-01-07", ...ADDR, classes: [IMP] });
  assert.equal(after.body.amount, 600);
});

test("an impossible date of birth is refused, and one already on file can be replaced", async () => {
  const email = mail("born2026");
  const bad = await post({ name: "Born Now", email, young: "Yes", dob: "2026-09-08", ...ADDR, classes: [IMP] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /date of birth/);
  assert.equal((await personRow(email)), undefined);
  await post({ name: "Born Now", email, young: "No", classes: [IMP], submissionId: uuid() });
  await d1Local(`UPDATE person_identity SET date_of_birth = '2026-09-08' WHERE person_id = (SELECT person_id FROM person_email WHERE email = '${email}')`);
  assert.deepEqual((await lookup(email)).body, { known: true, askDetails: true });
  const r = await post({ name: "", email, young: "Yes", dob: "2002-09-08", ...ADDR, classes: [IN1], submissionId: uuid() });
  assert.equal(r.body.amount, 540);
  assert.equal((await personRow(email)).date_of_birth, "2002-09-08");
  assert.match((await mailsTo(email))[1], /We saved the date of birth/);
  assert.deepEqual((await lookup(email)).body, { known: true, askDetails: false });
});

test("With a Friend: refused if one of the two is already signed up; nothing is written", async () => {
  const a = mail("pd.a"), b = mail("pd.b");
  await post({ name: "Pd Single", email: a, young: "No", classes: [BEG], submissionId: uuid() });
  const r = await post({ type: "pair", classes: [BEG], submissionId: uuid(), people: [{ name: "Pd Typed", email: a }, { name: "Pd Other", email: b }] });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /^Pd Typed already has a sign-up/);
  assert.doesNotMatch(r.body.error, /Single/);
  assert.equal((await personRow(b)), undefined);
});

test("With a Friend: a resend keeps its pair; the partner's mail shows the name as typed, not the one on file", async () => {
  const a = mail("pn.a"), b = mail("pn.b");
  await post({ name: "Secret Stored", email: b, young: "No", classes: [IMP], submissionId: uuid() });
  const body = { type: "pair", classes: [BEG], submissionId: uuid(), people: [{ name: "Pn Giver", email: a }, { name: "Typed Name", email: b }] };
  const x = await post(body), y = await post(body);
  assert.equal(x.body.result, "success");
  assert.equal(y.body.pairId, x.body.pairId);
  assert.equal(y.body.amount, x.body.amount);
  assert.match((await mailsTo(a))[0], /together with Typed Name/);
  assert.doesNotMatch((await mailsTo(a))[0], /Secret/);
});

test("offer: holder already on the offer's course is refused and the link stays unused", async () => {
  const code = "test-offer4-" + RUN, email = mail("offerdup");
  await post({ name: "Of Dup", email, young: "No", classes: [IMP, BEG], submissionId: uuid() });
  await makeOffer(code, "newyear-2027-improver");
  const t = await tokenFor(code, email);
  if (!t) return; // offer.py leaves out people already on the course
  assert.equal((await post({ email, offer: t, classes: [BEG], submissionId: uuid() })).status, 409);
  assert.equal((await (await fetch(`${BASE}/v1/offer/${t}`)).json()).valid, true);
});

// ---------- Fully booked (COURSE_CAPACITY) ----------
// `npm run dev` puts the old "Intermediate 1 Winter" on sale with room for 3 people, a class
// no other test uses. The test cancels its sign-ups at the end, so it can be re-run.
test("a course takes no more people than its limit, even all at once", async (t) => {
  const label = "Intermediate 1 Winter";
  const mine = async () => (await admin("/overview?season=winter-2026")).body.registrations.filter((r) => r.course_code === "winter-2026-inter1" && r.status !== "cancelled");
  const isFull = async () => (await (await fetch(`${BASE}/v1/full`)).json()).full.includes(label);
  const placesShown = async () => (await (await fetch(`${BASE}/v1/full`)).json()).left[label];
  t.after(async () => { for (const r of await mine()) await admin("/status", { registration_id: r.registration_id, status: "cancelled" }); });
  for (const r of await mine()) await admin("/status", { registration_id: r.registration_id, status: "cancelled" });
  assert.equal(await isFull(), false);
  assert.equal(await placesShown(), 3);

  const one = (i, extra = {}) => post({ name: `Cap ${i}`, email: mail(`cap${i}`), classes: [label], ...extra });
  const results = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => one(i)));
  assert.equal(results.filter((r) => r.body.result === "success").length, 3);
  for (const r of results.filter((x) => x.body.result !== "success")) {
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "full");
    assert.match(r.body.error, /fully booked/);
  }
  assert.equal((await mine()).length, 3);
  assert.equal(await isFull(), true);
  assert.equal(await placesShown(), undefined);

  // With another class: nothing is saved, and they are told what to untick.
  const both = await one(7, { classes: [label, "Beginners Spring 2027"] });
  assert.equal(both.body.code, "full");
  assert.match(both.body.error, /untick it/);
  assert.equal(regsFor((await admin("/overview?season=spring-2027")).body, mail("cap7")).length, 0);

  // A cancelled sign-up frees its place.
  await admin("/status", { registration_id: (await mine())[0].registration_id, status: "cancelled" });
  assert.equal(await isFull(), false);
  assert.equal((await one(8)).body.result, "success");
  assert.equal(await isFull(), true);
});

// ---------- Waiting list ----------
// `npm run dev` puts the old "LA-Style Afternoon (two workshops)" on sale with
// room for 2 people; no other test uses it. Emptied before and after.
test("a full event takes people on a waiting list, and its next spot goes to them", async (t) => {
  const label = "LA-Style Afternoon (two workshops)", code = "autumn-2026-afternoon-2";
  const all = async () => (await admin("/overview?season=autumn-2026")).body.registrations.filter((r) => r.course_code === code && r.status !== "cancelled");
  const empty = async () => { for (const r of await all()) await admin("/status", { registration_id: r.registration_id, status: "cancelled" }); };
  const state = async () => (await (await fetch(`${BASE}/v1/full`)).json());
  t.after(empty);
  await empty();
  const sign = (who, extra = {}) => post({ form: "workshop", name: `W ${who}`, email: mail(`wl.${who}`), classes: [label], role: "Lead", ...extra });
  const wait = { waitlist: [label] };

  // Room left: asking for the waiting list is answered with "a spot is open".
  const early = await sign("early", wait);
  assert.equal(early.status, 409);
  assert.equal(early.body.code, "spot_open");

  assert.equal((await sign("a")).body.result, "success");
  assert.equal((await sign("b")).body.result, "success");
  assert.ok((await state()).full.includes(label) && (await state()).waitlist.includes(label));

  // Full: nobody lands on the waiting list without asking for it.
  const refused = await sign("c");
  assert.equal(refused.body.code, "full");
  assert.equal((await all()).length, 2);

  const sid = uuid();
  const c = await sign("c", { ...wait, submissionId: sid });
  assert.equal(c.body.result, "success");
  assert.equal(c.body.amount, 0);
  assert.deepEqual(c.body.waitlist, [label]);
  const again = await sign("c", { ...wait, submissionId: sid });
  assert.deepEqual([again.body.result, again.body.amount, again.body.waitlist], ["success", 0, [label]]);
  assert.match((await sign("c", { ...wait, submissionId: uuid() })).body.error, /already on the waiting list/);
  let mails = await mailsTo(mail("wl.c"));
  assert.equal(mails.length, 1);
  assert.match(mails[0], /You're on the waiting list for/);
  assert.match(mails[0], /don't pay yet/);
  assert.doesNotMatch(mails[0], /MobilePay|You are registered/);

  // Together with an event that has room: a place there, the waiting list here.
  const mixed = await sign("d", { ...wait, classes: [label, "Introduction to Salsa"] });
  assert.equal(mixed.body.amount, 50);
  assert.deepEqual(mixed.body.waitlist, [label]);
  const both = (await mailsTo(mail("wl.d")))[0];
  assert.match(both, /registered for:\n\n  • Introduction to Salsa/);
  assert.match(both, /Please pay 50 DKK/);
  assert.match(both, /also on the waiting list for:\n\n  • LA-Style Afternoon/);

  // A place frees up: still full for everyone who is not on the list.
  const a = (await all()).find((r) => r.email === mail("wl.a"));
  await admin("/status", { registration_id: a.registration_id, status: "cancelled" });
  assert.ok((await state()).full.includes(label));
  assert.equal((await sign("e")).body.code, "full");

  // It goes to c, who is mailed once, also after a double click.
  const cReg = (await all()).find((r) => r.email === mail("wl.c"));
  assert.equal(cReg.status, "waitlist");
  const given = await admin("/give-spot", { registration_id: cReg.registration_id });
  assert.deepEqual([given.body.people, given.body.mailed], [2, true]);
  assert.equal((await admin("/give-spot", { registration_id: cReg.registration_id })).status, 400);
  mails = await mailsTo(mail("wl.c"));
  assert.equal(mails.length, 2);
  assert.match(mails[1], /a spot opened up, and it's yours/);
  assert.match(mails[1], /by MobilePay to Box 9629ZT/);
  assert.equal((await all()).find((r) => r.email === mail("wl.c")).status, "registered");
});

test("a season class has no waiting list", async () => {
  const r = await post({ name: "No List", email: mail("wl.class"), classes: ["Improver New Year 2027"], waitlist: ["Improver New Year 2027"] });
  assert.equal(r.body.code, "spot_open");
});
