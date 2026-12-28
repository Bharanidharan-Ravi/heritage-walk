// src/Component/Admin/submissionsUtil.js
//
// Shared helpers for the Submissions page: flatten nested form data, turn
// camelCase/snake_case keys into human labels, order columns consistently
// across cards, detail modal and exports, and evaluate the dynamic filter.
//
// Keeping this out of the page component means the Excel + PDF exports and
// the on-screen view share one source of truth for labels and ordering —
// the bug the user hit was each submission rendering its fields in a
// different order because `Object.entries` follows insertion order.

const ADDRESS_SUBKEYS = ["doorNo", "street", "line2", "city", "state", "pincode"];

// Flatten one level of nested objects (e.g. address.*) so the detail view
// and exports don't need to special-case them.
export function flattenFormData(formData = {}) {
  const out = {};
  for (const [k, v] of Object.entries(formData || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [sk, sv] of Object.entries(v)) {
        out[`${k}.${sk}`] = sv;
      }
    } else if (Array.isArray(v)) {
      out[k] = v.join(", ");
    } else {
      out[k] = v;
    }
  }
  return out;
}

// "firstName" -> "First Name", "address.doorNo" -> "Address · Door No",
// "heardAboutEvent" -> "Heard About Event". Keeps acronyms readable.
export function prettifyKey(key = "") {
  const parts = key.split(".");
  return parts
    .map((p) =>
      p
        .replace(/[_-]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase())
    )
    .join(" · ");
}

// Returns the ordered list of formData keys to show. Keys from
// `preferredOrder` come first in that order (if present in any submission);
// everything else follows in first-seen order.
export function orderedFormDataKeys(submissions, preferredOrder = []) {
  const seen = new Set();
  for (const s of submissions) {
    for (const k of Object.keys(flattenFormData(s.formData))) seen.add(k);
  }
  const lowerSeen = new Map([...seen].map((k) => [k.toLowerCase(), k]));
  const ordered = [];
  const used = new Set();
  for (const k of preferredOrder) {
    const real = lowerSeen.get(k.toLowerCase());
    if (real && !used.has(real)) {
      ordered.push(real);
      used.add(real);
    }
  }
  for (const k of seen) {
    if (!used.has(k)) ordered.push(k);
  }
  return ordered;
}

// Pull a value off the submission envelope OR the (flattened) formData.
export function readColumn(submission, column) {
  if (!submission) return "";
  const envelope = {
    id: submission.id,
    shortId: String(submission.id || "").slice(0, 8).toUpperCase(),
    submitterName: submission.submitterName,
    submitterEmail: submission.submitterEmail,
    status: submission.status,
    amountPaid: submission.amountPaid,
    currency: submission.currency,
    createdAt: submission.createdAt,
  };
  if (column in envelope) return envelope[column];
  const flat = flattenFormData(submission.formData);
  return flat[column] ?? "";
}

// Distinct non-empty values for a column, used by the filter's value
// dropdown. Comma-delimited values (e.g. the "Heard about event" checkbox
// stores them that way) are split so each option appears once.
export function distinctColumnValues(submissions, column) {
  const set = new Set();
  for (const s of submissions) {
    const raw = readColumn(s, column);
    if (raw == null || raw === "") continue;
    const parts = String(raw)
      .split(/\s*,\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of parts) set.add(p);
  }
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

const norm = (v) => (v == null ? "" : String(v)).trim().toLowerCase();

// Returns true when `row` passes every condition. A row with no conditions
// passes trivially.
export function matchesFilter(submission, conditions = []) {
  for (const c of conditions) {
    if (!c.column || !c.op) continue;
    const raw = readColumn(submission, c.column);
    const left = norm(raw);
    const right = norm(c.value);
    switch (c.op) {
      case "eq":
        if (left !== right) return false;
        break;
      case "neq":
        if (left === right) return false;
        break;
      case "contains":
        if (!left.includes(right)) return false;
        break;
      case "notContains":
        if (left.includes(right)) return false;
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const a = Number(raw);
        const b = Number(c.value);
        if (Number.isNaN(a) || Number.isNaN(b)) return false;
        if (c.op === "gt" && !(a > b)) return false;
        if (c.op === "gte" && !(a >= b)) return false;
        if (c.op === "lt" && !(a < b)) return false;
        if (c.op === "lte" && !(a <= b)) return false;
        break;
      }
      case "empty":
        if (left !== "") return false;
        break;
      case "notEmpty":
        if (left === "") return false;
        break;
      default:
        break;
    }
  }
  return true;
}

// Build the column catalogue for the filter column dropdown and for the
// Excel/PDF exports: envelope columns first, then formData columns in the
// stable order `orderedFormDataKeys` returns.
export function buildColumnCatalogue(submissions, envelopeColumns = [], preferredOrder = []) {
  const formKeys = orderedFormDataKeys(submissions, preferredOrder);
  return [
    ...envelopeColumns.map((c) => ({ ...c, source: "envelope" })),
    ...formKeys.map((k) => ({ key: k, label: prettifyKey(k), source: "formData" })),
  ];
}

export { ADDRESS_SUBKEYS };
