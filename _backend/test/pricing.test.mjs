// The price sheet: pricing.js on its own, no server or database needed
// (`node --test test/pricing.test.mjs`). Each row is one sign-up by one
// person; the amounts are what they pay per class.

import test from "node:test";
import assert from "node:assert/strict";
import { priceSignup } from "../src/pricing.js";
import { capacityOf, pairClosed } from "../src/util.js";

const env = { MULTI_CLASS_DISCOUNT_PCT: "10", PAIR_DISCOUNT_PCT: "20", VAT_PCT: "25" };
const course = (id, code, kind = "class", regular = 750, student = 600) =>
  ({ course_id: id, code, kind, price_regular: regular, price_student: student });
const BEG = course(1, "newyear-2027-beginners");
const IMP = course(2, "newyear-2027-improver");
const INT1 = course(3, "newyear-2027-int1");
const WS = course(9, "some-workshop", "workshop", 100, 80);
const OFFER = { course_id: 1, percent_off: 50, code: "improver-retake", label: "Improver retake" };

const amounts = (courses, { young = false, existing = [], ...ctx } = {}) =>
  priceSignup(courses.map((c, k) => ({ course: c, young, existing: !!existing[k] })), env, ctx).map((p) => p.amount);

const rows = [
  // what                                               courses            options                                         amounts
  ["one class, 30+",                                     [BEG],             {},                                             [750]],
  ["one class, under 30",                                [BEG],             { young: true },                                [600]],
  ["two classes: 10% off each",                          [IMP, INT1],       {},                                             [675, 675]],
  ["two classes, under 30",                              [IMP, INT1],       { young: true },                                [540, 540]],
  ["With a Friend: 20% off own price",                   [BEG],             { pair: true },                                 [600]],
  ["With a Friend, pay-now before VAT, 30+",             [BEG],             { pair: true, exVat: true },                    [480]],
  ["pay-now before VAT, 30+: without VAT",               [BEG],             { exVat: true },                                [600]],
  ["pay-now before VAT, under 30: unchanged",            [BEG],             { exVat: true, young: true },                   [600]],
  ["offer alone: 50%",                                   [BEG],             { offer: OFFER },                               [375]],
  ["offer alone, before VAT, 30+",                       [BEG],             { offer: OFFER, exVat: true },                  [300]],
  ["offer alone, under 30",                              [BEG],             { offer: OFFER, young: true },                  [300]],
  ["offer + another class: 10% there, 50% on its class", [IMP, BEG],        { offer: OFFER },                               [675, 375]],
  ["offer + another class, under 30",                    [IMP, BEG],        { offer: OFFER, young: true },                  [540, 300]],
  ["offer + two other classes",                          [IMP, INT1, BEG],  { offer: OFFER },                               [675, 675, 375]],
  ["offer smaller than 10%: the 10% wins",               [IMP, BEG],        { offer: { ...OFFER, percent_off: 5 } },        [675, 675]],
  ["offer on a class already booked: not used",          [BEG, IMP],        { offer: OFFER, existing: [true] },             [675, 675]],
  ["offer is ignored in a pair",                         [BEG],             { pair: true, offer: OFFER },                   [600]],
  ["invite: 150 off the first class",                    [BEG],             { inviteDkk: 150, inviteCode: "AB3CD4" },       [600]],
  ["invite with two classes: after the 10%, once",       [IMP, INT1],       { inviteDkk: 150, inviteCode: "AB3CD4" },       [525, 675]],
  ["invite in a pair: 75 each",                          [BEG],             { pair: true, inviteDkk: 75, inviteCode: "X" }, [525]],
  ["workshop: list price, no 10%, no VAT cut",           [WS, IMP],         { exVat: true },                                [100, 600]],
  ["workshop + two classes: classes 10%",                [WS, IMP, INT1],   {},                                             [100, 675, 675]],
];

for (const [what, courses, opts, want] of rows) {
  test(`price: ${what}`, () => assert.deepEqual(amounts(courses, opts), want));
}

test("labels and flags say what was applied", () => {
  const [imp, beg] = priceSignup([{ course: IMP }, { course: BEG }], env, { offer: OFFER });
  assert.equal(imp.label, "10%");
  assert.equal(beg.label, "Improver retake 50%");
  assert.equal(beg.offered, true);
  assert.equal(imp.offered, false);
  const [pair] = priceSignup([{ course: BEG }], env, { pair: true, inviteDkk: 75, inviteCode: "AB3CD4" });
  assert.equal(pair.label, "20% + invite AB3CD4");
  assert.equal(pair.invited, true);
});

test("a course without a price stays unpriced", () => {
  const [p] = priceSignup([{ course: null }], env, {});
  assert.equal(p.amount, null);
  assert.equal(p.rule, "no-price");
});

test("With a Friend closes after its last day, only for the listed course", () => {
  const days = "newyear-2027-beginners=2026-12-29";
  assert.equal(pairClosed(days, "newyear-2027-beginners", "2026-12-29"), false);
  assert.equal(pairClosed(days, "newyear-2027-beginners", "2026-12-30"), true);
  assert.equal(pairClosed(days, "spring-2027-beginners", "2027-02-01"), false);
  assert.equal(pairClosed(undefined, "newyear-2027-beginners", "2027-02-01"), false);
});

test("capacity: 24 for every event, a course's own number wins, classes have none", () => {
  const env = { EVENT_CAPACITY: "24", COURSE_CAPACITY: "big-night=40, small-class=10" };
  assert.equal(capacityOf(env, { code: "some-event", kind: "workshop" }), 24);
  assert.equal(capacityOf(env, { code: "big-night", kind: "workshop" }), 40);
  assert.equal(capacityOf(env, { code: "small-class", kind: "class" }), 10);
  assert.equal(capacityOf(env, { code: "some-class", kind: "class" }), null);
  assert.equal(capacityOf({}, { code: "some-event", kind: "workshop" }), null);
});
