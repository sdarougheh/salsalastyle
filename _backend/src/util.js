// Small helpers shared by the request handlers.

export function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const headers = { Vary: "Origin" };
  if (allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

export function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extra },
  });
}

// The forms post JSON without a Content-Type (text/plain), which keeps the
// request "simple" and avoids a CORS preflight. So the body is read as text.
export async function readJson(request) {
  const text = await request.text();
  if (text.length > 20000) throw new HttpError(413, "Request too large");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Body is not valid JSON");
  }
}

export class HttpError extends Error {
  // extra: more fields for the JSON answer, e.g. { code: "already_registered" }.
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function clean(value, max = 500) {
  if (value === undefined || value === null) return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}

export function cleanMultiline(value, max = 4000) {
  if (value === undefined || value === null) return "";
  return String(value).replace(/\r\n/g, "\n").trim().slice(0, max);
}

// "Beginners  New Year 2027" -> "beginners new year 2027", the form the
// course_alias table stores (see _db/seed.sql).
export function normAlias(label) {
  return clean(label).toLowerCase();
}

export function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Age in whole years on `onDate` (both YYYY-MM-DD).
export function ageOn(dob, onDate) {
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = onDate.split("-").map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

// A date of birth a dance student can have. People do pick this year in the
// date field (a real sign-up was "born" in 2026); such a date counts as missing.
export function isPlausibleDob(dob, today = copenhagenToday()) {
  if (!dob || !isIsoDate(dob)) return false;
  const age = ageOn(dob, today);
  return age >= 10 && age <= 100;
}

// Today's date in Copenhagen as YYYY-MM-DD, whatever the server's time zone.
export function copenhagenToday(now = new Date()) {
  return now.toLocaleDateString("sv-SE", { timeZone: "Europe/Copenhagen" });
}

// Is With a Friend over for this course? `lastDays` is PAIR_LAST_DAYS from
// wrangler.toml: "code=YYYY-MM-DD,...". The last day itself still counts.
export function pairClosed(lastDays, code, today) {
  for (const entry of clean(lastDays).split(",")) {
    const [c, day] = entry.split("=").map((x) => x.trim());
    if (c === code && day) return today > day;
  }
  return false;
}

// The most people a course takes: its own number in COURSE_CAPACITY
// ("code=40,..."), else EVENT_CAPACITY for an event (workshop). null = no limit.
export function capacityOf(env, course) {
  for (const entry of clean(env.COURSE_CAPACITY).split(",")) {
    const [c, n] = entry.split("=").map((x) => x.trim());
    if (c && c === course.code && /^\d+$/.test(n || "")) return Number(n);
  }
  return course.kind === "workshop" && /^\d+$/.test(clean(env.EVENT_CAPACITY)) ? Number(clean(env.EVENT_CAPACITY)) : null;
}

export function nowIso() {
  return new Date().toISOString();
}

// Constant-time string comparison, for the admin token.
export function safeEqual(a, b) {
  const ea = new TextEncoder().encode(String(a));
  const eb = new TextEncoder().encode(String(b));
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}

export function randomRef(prefix, length = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return prefix + out;
}

export function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
