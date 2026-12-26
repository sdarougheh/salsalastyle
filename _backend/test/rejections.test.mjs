// The Brevo rejection check, against an in-memory SQLite and a fake Brevo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { checkRejections, rejectionText } from "../src/rejections.js";

function setup(events) {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE person_email (person_id INTEGER, email TEXT, is_primary INTEGER);
            CREATE TABLE person_identity (person_id INTEGER, full_name TEXT);
            CREATE TABLE email_outbox (email_id INTEGER PRIMARY KEY, kind TEXT, to_address TEXT, subject TEXT, body_text TEXT, person_id INTEGER, dedupe_key TEXT UNIQUE);
            INSERT INTO person_identity VALUES (1,'Typo Person'),(2,'Fine Person');
            INSERT INTO person_email VALUES (1,'typo@gmail.comi',1),(2,'fine@x.dk',1);`);
  raw.exec(readFileSync(new URL("../migrations/0008_email_rejections.sql", import.meta.url), "utf8"));
  const prepare = (sql) => {
    let args = [];
    const s = { bind: (...a) => ((args = a), s), first: async () => raw.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: raw.prepare(sql).all(...args) }),
      run: async () => ({ meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }) };
    return s;
  };
  const urls = [];
  const state = { events, status: 200 };
  const fetcher = async (u) => (urls.push(u), new Response(state.status === 200 ? JSON.stringify({ events: state.events }) : "nope", { status: state.status }));
  const env = { BREVO_API_KEY: "k", ALERT_EMAIL: "info@salsalastyle.dk", DB: { prepare } };
  return { raw, urls, state, run: (now) => checkRejections(env, { fetcher, now: new Date(now) }), alerts: () => raw.prepare("SELECT * FROM email_outbox").all() };
}
const bounce = { email: "Typo@gmail.comi", event: "softBounces", messageId: "<1>", reason: "no such domain", subject: "Spot", date: "2026-12-26T11:35:20.000+01:00" };

test("a rejection is stored and alerted once, after 15 minutes", async () => {
  const s = setup([bounce, { email: "fine@x.dk", event: "delivered", messageId: "<2>", date: "2026-12-26T11:35:20.000+01:00" }]);
  await s.run("2026-12-26T10:40:00Z");
  assert.equal(s.raw.prepare("SELECT event_at FROM email_rejection").get().event_at, "2026-12-26 10:35:20");
  assert.equal(s.alerts().length, 0);
  await s.run("2026-12-26T10:55:00Z");
  await s.run("2026-12-26T11:00:00Z");
  assert.equal(s.alerts().length, 1);
  assert.match(s.alerts()[0].subject, /Typo Person/);
  assert.match(s.alerts()[0].body_text, /no such domain/);
  assert.match(s.urls[0], /days=30/);
  assert.match(s.urls[1], /days=3$/);
});

test("delivered later: no alert, resolved", async () => {
  const s = setup([bounce, { ...bounce, event: "delivered", messageId: "<3>", date: "2026-12-26T11:37:00.000+01:00" }]);
  await s.run("2026-12-26T11:30:00Z");
  assert.equal(s.alerts().length, 0);
  assert.ok(s.raw.prepare("SELECT resolved_at FROM email_rejection").get().resolved_at);
});

test("delivered BEFORE the rejection does not resolve it", async () => {
  const s = setup([bounce, { ...bounce, event: "delivered", messageId: "<0>", date: "2026-12-26T09:00:00.000+01:00" }]);
  await s.run("2026-12-26T11:30:00Z");
  assert.equal(s.alerts().length, 1);
});

test("a corrected address gives no alert", async () => {
  const s = setup([bounce]);
  s.raw.exec("UPDATE person_email SET email = 'typo@gmail.com' WHERE person_id = 1");
  await s.run("2026-12-26T11:30:00Z");
  assert.equal(s.alerts().length, 0);
});

test("a rejected alert mail does not cause another alert", async () => {
  const s = setup([{ ...bounce, email: "info@salsalastyle.dk" }]);
  await s.run("2026-12-26T11:30:00Z");
  assert.equal(s.raw.prepare("SELECT COUNT(*) AS n FROM email_rejection").get().n, 0);
});

test("Brevo down: recorded, not thrown, and cleared by the next good check", async () => {
  const s = setup([]);
  s.state.status = 401;
  assert.match((await s.run("2026-12-26T11:30:00Z")).error, /401/);
  assert.match(s.raw.prepare("SELECT last_error FROM email_rejection_check").get().last_error, /401/);
  s.state.status = 200;
  await s.run("2026-12-26T11:35:00Z");
  assert.equal(s.raw.prepare("SELECT last_error FROM email_rejection_check").get().last_error, null);
});

test("the cron runs the check only on the hour", async () => {
  const { runCron } = await import("../src/index.js");
  const calls = [], real = globalThis.fetch;
  globalThis.fetch = async (u) => (calls.push(String(u)), new Response('{"events":[]}'));
  try {
    const none = { bind: () => none, first: async () => null, all: async () => ({ results: [] }), run: async () => ({ meta: { changes: 0 } }) };
    const env = { BREVO_API_KEY: "k", DB: { prepare: () => none } };
    for (const m of ["05", "30", "55"]) await runCron(env, new Date(`2026-12-26T12:${m}:00Z`));
    assert.equal(calls.length, 0);
    await runCron(env, new Date("2026-12-26T13:00:00Z"));
    assert.equal(calls.length, 1);
  } finally { globalThis.fetch = real; }
});

test("event names, in both of Brevo's spellings", () => {
  for (const e of ["hardBounces", "hard_bounce", "softBounces", "soft_bounce", "blocked", "invalid", "invalid_email", "error", "spam"]) assert.ok(rejectionText(e), e);
  for (const e of ["delivered", "requests", "opened", "loadedByProxy", "deferred", "clicks"]) assert.equal(rejectionText(e), null);
});
