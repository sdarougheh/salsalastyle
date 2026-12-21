// Prices are computed here, on the server, never taken from the page. This is
// a pure function: no database, so test/pricing.test.mjs can pin every price.
//
// The per-course prices come from the `course` table (seeded from
// _db/seed.sql, which mirrors _data/pricing.yml): price_regular is the 30+
// price including VAT, price_student the VAT-free under-30 price.
//
// Each line (one class for one person) is priced in four fixed steps
// (decided 21 Dec 2026, so deals never pile on top of each other):
//
//   1. Basis: the list price for the person's age. Pay-now sign-ups before
//      VAT_FROM: a 30+ class without the VAT (750 -> 600). A tax fact, not a
//      discount; it ends on VAT_FROM.
//   2. ONE percentage per line, the biggest that applies:
//        * With a Friend: PAIR_DISCOUNT_PCT (a pair gets nothing else)
//        * two or more classes in one sign-up: MULTI_CLASS_DISCOUNT_PCT each
//        * an offer (offer table) on its own course: its percent_off
//      e.g. Improver + Beginners with a 50% offer: Improver 10%, Beginners 50%.
//      An offer only wins if it is bigger than the 10%; otherwise its link
//      stays unused.
//   3. The invite discount (fixed DKK) off the first newly booked class.
//      Never together with an offer (registrations.js does not pass both).
//   4. Referral credit, as a payment, in registrations.js (it needs the DB).
//
// Workshops (kind 'workshop') are always their own list price: no multi,
// no ex-VAT cut, no invite. With a Friend is limited to PAIR_COURSES
// (registrations.js), so it never reaches a workshop.
//
// Anything without a price (a workshop not given one in seed.sql, an
// unmatched class name) gets null and the rule 'no-price', so the admin page
// shows it as "amount to be set".

function pct(env, name, fallback) {
  const n = Number(env[name]);
  return Number.isFinite(n) ? n : fallback;
}

function basePrice(course, young) {
  if (!course) return null;
  const p = young ? course.price_student : course.price_regular;
  return p === null || p === undefined ? null : Number(p);
}

// lines: [{ course, young, existing? }] for ONE person's sign-up. An
//   `existing` line (already registered) counts towards the two-class
//   discount but gets no offer or invite (the caller keeps its stored amount).
// ctx: { pair, exVat, offer: { course_id, percent_off, code, label } | null,
//        inviteDkk, inviteCode }
// Returns, in the same order: [{ amount, rule, label, exVat, offered, invited, inputs }]
export function priceSignup(lines, env, ctx = {}) {
  const multi = pct(env, "MULTI_CLASS_DISCOUNT_PCT", 10);
  const pairPct = pct(env, "PAIR_DISCOUNT_PCT", 20);
  const vatPct = pct(env, "VAT_PCT", 25);
  const isClass = (l) => l.course && l.course.kind === "class";
  const classes = lines.filter((l) => isClass(l) && basePrice(l.course, l.young) !== null).length;
  const multiApplies = !ctx.pair && classes >= 2;
  let inviteLeft = ctx.inviteDkk > 0 ? ctx.inviteDkk : 0;

  return lines.map((l) => {
    const base = basePrice(l.course, l.young);
    const inputs = { course: l.course ? l.course.code : null, young: !!l.young, base, classes_in_signup: classes };
    if (base === null) return { amount: null, rule: "no-price", label: null, exVat: false, offered: false, invited: false, inputs };

    // 1. Basis.
    const exVat = !!ctx.exVat && !l.young && isClass(l);
    const basis = exVat ? Math.round((base * 100) / (100 + vatPct)) : base;

    // 2. The one biggest percentage.
    let deal = null;
    if (ctx.pair) deal = { kind: "pair", pct: pairPct, rule: `pair-${pairPct}%` };
    else {
      if (multiApplies && isClass(l)) deal = { kind: "multi", pct: multi, rule: `multi-${multi}%` };
      const o = ctx.offer;
      if (o && !l.existing && l.course.course_id === o.course_id && o.percent_off > (deal ? deal.pct : 0)) {
        deal = { kind: "offer", pct: o.percent_off, rule: `offer-${o.code}-${o.percent_off}%` };
      }
    }
    let amount = deal ? Math.round((basis * (100 - deal.pct)) / 100) : basis;
    let rule = (deal ? deal.rule : "single") + (exVat ? "+exvat" : "");

    // 3. Invite discount, once, on the first newly booked class.
    const invited = inviteLeft > 0 && !l.existing && isClass(l);
    if (invited) {
      amount = Math.max(0, amount - inviteLeft);
      rule += `+invite-${inviteLeft}`;
      inviteLeft = 0;
    }

    const label = deal && deal.kind === "pair" ? `${pairPct}%` + (invited ? ` + invite ${ctx.inviteCode}` : "")
      : deal && deal.kind === "offer" ? `${ctx.offer.label} ${deal.pct}%`
      : invited ? `invite ${ctx.inviteCode}`
      : deal && deal.kind === "multi" ? `${multi}%`
      : null;
    return { amount, rule, label, exVat, offered: !!deal && deal.kind === "offer", invited, inputs };
  });
}
