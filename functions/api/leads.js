/**
 * POST /api/leads — store a contact lead, then (optionally) tell the owner.
 * Bind Cloudflare Pages LEADS (KV) or DB (D1). Otherwise 503.
 * Optional: service binding LEAD_NOTIFY -> the internal lead-notify Worker
 * (linus10x/desk-ops systems/lead-notify). It emails the owner's verified
 * inbox after the lead is stored. Storage stays the source of truth: a
 * notification failure never changes the visitor's response.
 *
 * Spam screen (no external service): a hidden honeypot field, a minimum
 * time on page, and two soft content signals. Suspected spam gets the same
 * 303 as a real lead, so bots learn nothing. It is kept under `spam:<id>`
 * (KV, 30-day TTL, metadata spam=1) and never sent to LEAD_NOTIFY, so
 * `lead:` counts stay clean. With D1 only, spam is dropped, because the
 * leads table has no spam column and adding one is a schema change.
 */

const MAX = {
  name: 120,
  email: 120,
  interest: 80,
  notes: 1000,
  source: 40,
};

const INTERESTS = new Set([
  "pe-tech-health",
  "expert-call",
  "permanent",
  "interim",
  "fractional",
  "board",
  "founder-advisory",
  "autonomy-ladder",
  "unsure",
]);

function bad(status, message, fields) {
  const body = { ok: false, error: message };
  if (fields && Object.keys(fields).length) body.fields = fields;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function ok(id) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: `/?lead=${encodeURIComponent(id)}#h-contact`,
      "cache-control": "no-store",
    },
  });
}

const MIN_FILL_MS = 3000; // a person can't pick an interest and submit faster
const SPAM_TTL_S = 60 * 60 * 24 * 30;
const RESEND_TTL_S = 60 * 60 * 24; // a sender flagged once stays flagged for a day
const resendKey = (email) => `spamsender:${String(email || "").toLowerCase()}`;
// Phrases sellers paste into contact forms. Lowercase; matched as substrings.
const PITCH_PHRASES = [
  "through your contact form",
  "via your contact form",
  "through your contact page",
  "mit study",
  "times more likely",
  "we call them",
  "we make that call",
  "book a demo",
  "free trial",
  "unsubscribe",
  "reply stop",
  "opt out",
  "opt-out",
  "no longer wish to receive",
  "guest post",
  "backlinks",
  "first page of google",
  "more leads",
];

// Whole-message match only: the bot's note is one short line and nothing else.
const PRICE_TEMPLATE = /^(hi|hello|hey)?[,!. ]*i (wanted|want|would like) to know your price[.!?]*$/i;

/**
 * Returns the reasons a submission looks automated ([] = looks human).
 * Hard signals: honeypot filled; submitted under MIN_FILL_MS after page load.
 * Vendor pitch: notes contain 2+ distinct cold-pitch phrases (PITCH_PHRASES),
 * e.g. the 2026-11-20 "lead-calling service" template. One phrase alone is
 * never enough, so a real buyer who mentions "our AI" is still a lead.
 * Soft signals (spam only when two fire): notes contain letters but none
 * are Latin; name is one CamelCase token like "RobertLot"; notes are the
 * short "I wanted to know your price" template that campaign rotates into
 * English (seen 2026-11-23 06:03 CT). A real visitor asking about price
 * trips only one soft signal and stays a lead.
 * A missing or garbled timestamp (no JavaScript) is never counted against
 * the visitor.
 */
export function spamReasons(data, now = Date.now()) {
  const hard = [];
  if (String(data.website || "").trim() !== "") hard.push("honeypot");
  const ts = Number(data.ts);
  if (Number.isFinite(ts) && ts > 0 && now - ts >= 0 && now - ts < MIN_FILL_MS) {
    hard.push("too_fast");
  }
  const lower = String(data.notes || "").toLowerCase();
  const pitchHits = PITCH_PHRASES.filter((p) => lower.includes(p)).length;
  if (pitchHits >= 2) hard.push("vendor_pitch");
  if (hard.length) return hard;

  const soft = [];
  const notes = String(data.notes || "");
  if (/\p{L}/u.test(notes) && !/\p{Script=Latin}/u.test(notes)) soft.push("non_latin_notes");
  if (/^[A-Z][a-z]+[A-Z][a-z]+$/.test(String(data.name || "").trim())) soft.push("camelcase_name");
  if (PRICE_TEMPLATE.test(notes.trim())) soft.push("price_template");
  return soft.length >= 2 ? soft : [];
}

function clip(value, n) {
  return String(value || "")
    .trim()
    .slice(0, n);
}

const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_LETTER = /\p{L}/u;

function asText(value) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * Required fields for the contact form. Name and email must be present,
 * within their max length, and equal to their trimmed form: whitespace-only
 * and surrounding spaces are rejected, not stored. Name must contain a
 * letter. Email must match the same shape the input pattern uses. Interest
 * must be one of INTERESTS. The page shows these messages inline.
 */
export function leadFieldErrors(data) {
  const errors = {};
  const name = asText(data && data.name);
  const email = asText(data && data.email);
  const interest = asText(data && data.interest);

  if (!name.trim() || name !== name.trim()) errors.name = "Enter your name.";
  else if (name.length > MAX.name || !NAME_LETTER.test(name)) errors.name = "Enter your name using letters.";

  const emailTrim = email.trim();
  if (!emailTrim) errors.email = "Enter your email.";
  else if (email !== emailTrim || emailTrim.length > MAX.email || !EMAIL_RX.test(emailTrim)) {
    errors.email = "Enter a valid email address.";
  }

  if (!interest.trim() || interest !== interest.trim() || !INTERESTS.has(interest.trim())) {
    errors.interest = "Select an interest.";
  }
  return errors;
}

function notifyOwner(context, record) {
  const svc = context.env && context.env.LEAD_NOTIFY;
  if (!svc || typeof svc.fetch !== "function") return false;
  const body = JSON.stringify({
    site: "kunjarbhaduri.com",
    kind: "advisory inquiry",
    id: record.id,
    created_at: record.created_at,
    fields: {
      name: record.name,
      email: record.email,
      interest: record.interest,
      notes: record.notes,
      source: record.source,
    },
  });
  const p = svc
    .fetch("https://lead-notify/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    })
    .catch(() => null);
  if (typeof context.waitUntil === "function") context.waitUntil(p);
  return true;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const ctype = request.headers.get("content-type") || "";
  let data;
  try {
    if (ctype.includes("application/json")) {
      data = await request.json();
    } else {
      const form = await request.formData();
      data = Object.fromEntries(form.entries());
    }
  } catch {
    return bad(400, "Could not read the form.");
  }

  const errors = leadFieldErrors(data);
  if (Object.keys(errors).length) {
    return bad(400, errors.name || errors.email || errors.interest, errors);
  }

  const name = clip(data.name, MAX.name);
  const email = clip(data.email, MAX.email).toLowerCase();
  const interest = clip(data.interest, MAX.interest);
  const notes = clip(data.notes, MAX.notes);
  const source = clip(data.source, MAX.source) || "kunjarbhaduri-com";

  const id = crypto.randomUUID();
  const created_at = new Date().toISOString();
  const record = { id, created_at, name, email, interest, notes, source };

  const reasons = spamReasons(data);
  // 2026-11-20 (NTCI): a pitch caught by the honeypot came back 8 s later
  // from the same address with an empty note and got through. Same sender
  // within a day of a spam flag = spam. A failed lookup never blocks a lead.
  if (!reasons.length && env.LEADS && typeof env.LEADS.get === "function") {
    try {
      if (await env.LEADS.get(resendKey(email))) reasons.push("repeat_after_spam");
    } catch {
      // best-effort
    }
  }
  if (reasons.length) {
    try {
      if (env.LEADS) {
        await env.LEADS.put(
          `spam:${id}`,
          JSON.stringify({ ...record, spam: 1, reasons }),
          {
            expirationTtl: SPAM_TTL_S,
            metadata: { interest, created_at, spam: 1, reasons: reasons.join(",") },
          }
        );
      }
    } catch {
      // Spam storage is best-effort; the bot still gets the normal response.
    }
    try {
      if (env.LEADS) {
        await env.LEADS.put(resendKey(email), "1", { expirationTtl: RESEND_TTL_S });
      }
    } catch {
      // best-effort
    }
    return ok(id);
  }

  try {
    if (env.LEADS) {
      await env.LEADS.put(`lead:${id}`, JSON.stringify(record), {
        metadata: { interest, created_at },
      });
      notifyOwner(context, record);
      return ok(id);
    }
    if (env.DB) {
      await env.DB.prepare(
        `INSERT INTO leads (id, created_at, name, email, interest, notes, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, created_at, name, email, interest, notes, source)
        .run();
      notifyOwner(context, record);
      return ok(id);
    }
  } catch {
    return bad(500, "Could not store the lead.");
  }

  return bad(
    503,
    "Lead storage is not configured yet. Use Calendly or LinkedIn."
  );
}

export async function onRequestGet() {
  return bad(405, "POST a lead to this URL.");
}
