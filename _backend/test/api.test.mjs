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
  assert.equal(known.body.amount, 750);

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
  assert.equal(early.body.amount, 750);
  assert.equal(early.body.credit, 0);

  const [freg] = regsFor((await admin("/overview")).body, friendEmail);
  await admin("/mark-paid", { registration_ids: [freg.registration_id], method: "mobilepay" });
  let ref = (await admin("/overview")).body.referrals.find((r) => r.referrer_email === studentEmail);
  assert.equal(ref.status, "owed");
  // Owed credit cannot be "paid out" twice by mistake once it is used; first use it.
  const next = await post({ name: "Cred Student", email: studentEmail, young: "No", classes: ["Intermediate 1 New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead" } });
  assert.equal(next.body.credit, 150);
  assert.equal(next.body.amount, 600);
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
  assert.equal(reg.amount_due_dkk, 600);
  await admin("/status", { registration_id: reg.registration_id, status: "cancelled" });
  ov = (await admin("/overview")).body;
  assert.equal(ov.referrals.find((r) => r.referrer_email === studentEmail).status, "owed");
  assert.equal(regsFor(ov, studentEmail).find((r) => r.registration_id === reg.registration_id).amount_due_dkk, 750);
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
import { execFileSync } from "node:child_process";
function makeOffer(code, eligible, percent = 50) {
  const sql = execFileSync("python3", ["-I", "scripts/offer.py", "--local", "--code", code, "--course", "newyear-2027-beginners",
    "--percent", String(percent), "--eligible", eligible, "--label", "Improver retake",
    "--headline", "Test headline."], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  execFileSync("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--command", sql], { stdio: "ignore" });
}
function d1Local(sql) {
  return JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--json", "--command", sql], { encoding: "utf8" }))[0].results;
}
function tokenFor(code, email) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "salsalastyle", "--local", "--json", "--command",
    `SELECT t.token FROM offer_token t JOIN offer o ON o.offer_id = t.offer_id JOIN person_email e ON e.person_id = t.person_id
     WHERE o.code = '${code}' AND e.email = '${email}'`], { encoding: "utf8" });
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
  makeOffer(code, "newyear-2027-improver");
  const t30 = tokenFor(code, imp30), tYoung = tokenFor(code, impYoung);
  assert.match(t30, /^[A-Z2-9]{8}$/);
  assert.equal(tokenFor(code, outsider), null);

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
  const mails = d1Local(`SELECT body_text FROM email_outbox WHERE to_address = '${imp30}' AND kind = 'confirmation'`);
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
  makeOffer(code, "newyear-2027-improver");
  const t = tokenFor(code, imp);
  // Another class only: the token is ignored, normal price.
  const other = await post({ name: "Mix Er", email: imp, young: "No", offer: t, classes: ["Intermediate 1 New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead" } });
  assert.equal(other.body.amount, 750);
  assert.equal(other.body.offer, null);
  assert.equal((await (await fetch(`${BASE}/v1/offer/${t}`)).json()).valid, true);
});

test("offer + another class in one sign-up: 10% on the other class, the offer on its own class", async () => {
  const code = "test-offer3-" + RUN;
  const imp = mail("offerboth");
  await post({ name: "Bo Th", email: imp, young: "No", classes: ["Improver New Year 2027"], roles: { "Improver New Year 2027": "Lead" } });
  makeOffer(code, "newyear-2027-improver");
  const t = tokenFor(code, imp);
  // Improver already booked (750 stays); now Intermediate 1 + Beginners with the link.
  const r = await post({ name: "Bo Th", email: imp, young: "No", offer: t,
    classes: ["Intermediate 1 New Year 2027", "Beginners New Year 2027"], roles: { "Intermediate 1 New Year 2027": "Lead", "Beginners New Year 2027": "Lead" } });
  assert.equal(r.body.result, "success");
  // Mixed sign-up: not pay-now, so no ex-VAT cut: 675 + 375 (+ Improver counted? no: classes in THIS sign-up only).
  assert.equal(r.body.amount, 675 + 375);
  assert.deepEqual(r.body.offer, { label: "Improver retake", percent: 50 });
});
