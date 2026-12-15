// Prices are computed here, on the server, never taken from the page.
//
// The per-course prices come from the `course` table (seeded from
// _db/seed.sql, which mirrors _data/pricing.yml): price_regular is the 30+
// price including VAT, price_student the VAT-free under-30 price. On top of
// that, two rules mirror the site:
//
//   * two or more classes in one sign-up: each class MULTI_CLASS_DISCOUNT_PCT
//     off (10% -> 1350 / 1080 for two, as on the site). Three or more classes
//     simply continue the same rule, since the site has no price for them.
//   * With a Friend: each person PAIR_DISCOUNT_PCT off their own price
//     (20% -> 600 each 30+, 480 each under 30).
//
// Workshops (kind 'workshop') are priced from the same columns, but only
// classes count towards, and get, the multi-class discount: a workshop is
// always its own list price (rule 'single'). With a Friend is limited to
// PAIR_COURSES, so it never reaches a workshop.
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

// items: [{ course, young }] for ONE person's sign-up.
// Returns [{ amount, rule, inputs }] in the same order.
export function priceSignup(items, env, { pair = false } = {}) {
  const multi = pct(env, "MULTI_CLASS_DISCOUNT_PCT", 10);
  const pairPct = pct(env, "PAIR_DISCOUNT_PCT", 20);
  const priced = items.filter((i) => i.course && i.course.kind === "class" && basePrice(i.course, i.young) !== null);
  const multiApplies = !pair && priced.length >= 2;

  return items.map((item) => {
    const base = basePrice(item.course, item.young);
    const inputs = {
      course: item.course ? item.course.code : null,
      young: !!item.young,
      base,
      classes_in_signup: priced.length,
    };
    if (base === null) return { amount: null, rule: "no-price", inputs };
    if (pair) {
      return { amount: Math.round((base * (100 - pairPct)) / 100), rule: `pair-${pairPct}%`, inputs };
    }
    if (multiApplies && item.course.kind === "class") {
      return { amount: Math.round((base * (100 - multi)) / 100), rule: `multi-${multi}%`, inputs };
    }
    return { amount: base, rule: "single", inputs };
  });
}
