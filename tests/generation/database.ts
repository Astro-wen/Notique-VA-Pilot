import { randomUUID } from "node:crypto";

// A database held in memory that answers the way PostgREST does, as in tests/followed.test.ts. It is what lets the
// generation test run the product's own handlers, from createEvent to the first draft, with no real database.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

const NAMES = ["profiles", "assignments", "projects", "events", "transcript_lines", "facts", "tasks", "task_messages", "task_drafts", "audit_log", "share_links", "files", "watches", "client_contacts", "contact_prefs", "notifications", "push_devices", "mail_senders", "mail_messages", "mailboxes"];
export const tables: Record<string, Row[]> = Object.fromEntries(NAMES.map((name) => [name, []]));

let clock = Date.now();
let numbers = 0;

const DEFAULTS: Record<string, () => Row> = {
  facts: () => ({ verdict: "pending", resolved_at: null, verified_by: null }),
  tasks: () => ({ number: (numbers += 1), eta: null, logged_ms: 0, requested_via: null, created_by: null }),
  events: () => ({ settles: [], speaker_map: {}, checks: {}, review_ms: 0 }),
  watches: () => ({ status: "active", last_checked_at: null, last_result: null, met_at: null, task_id: null }),
};

/** The rows of another table that a query asks for beside its own. */
const JOINS: Record<string, (row: Row) => Row> = {
  facts: (r) => ({ events: tables.events.find((e) => e.id === r.event_id), tasks: tables.tasks.filter((t) => t.origin_fact_id === r.id) }),
  tasks: (r) => ({ note: tables.facts.find((f) => f.id === r.origin_fact_id) ?? null }),
  task_messages: (r) => ({ tasks: tables.tasks.find((t) => t.id === r.task_id) }),
};

function passes(row: Row, column: string, expr: string): boolean {
  if (expr.startsWith("not.")) return !passes(row, column, expr.slice(4));
  const [table, joined] = column.split(".");
  const raw = row[column] ?? (joined ? row[table]?.[joined] : undefined);
  const value = raw === null || raw === undefined ? null : String(raw);
  if (expr === "is.null") return value === null;
  if (value === null) return false;
  const [op, wanted] = [expr.slice(0, expr.indexOf(".")), expr.slice(expr.indexOf(".") + 1)];
  if (op === "eq") return value === wanted;
  if (op === "neq") return value !== wanted;
  if (op === "gte") return value >= wanted;
  if (op === "lte") return value <= wanted;
  if (op === "gt") return value > wanted;
  if (op === "lt") return value < wanted;
  if (op === "in") return wanted.slice(1, -1).split(",").map((v) => v.replace(/^"|"$/g, "")).includes(value);
  throw new Error(`the database in memory does not know the filter ${column}=${expr}`);
}

export function answer(url: URL, init: RequestInit | undefined): Response {
  const name = url.pathname.slice("/rest/v1/".length);
  if (!tables[name]) return Response.json({ code: "PGRST205", message: `no table ${name}` }, { status: 404 });
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const headers = new Headers(init?.headers);
  // An "or" only narrows what is read, and the product judges every row again.
  const filters = [...url.searchParams].filter(([k]) => !["select", "order", "columns", "limit", "offset", "or", "on_conflict"].includes(k));
  const join = method === "GET" && (url.searchParams.get("select") ?? "").includes("(") ? JOINS[name] : undefined;
  let out = (join ? tables[name].map((r) => ({ ...join(r), ...r })) : tables[name]).filter((r) => filters.every(([k, v]) => passes(r, k, v)));
  if (method === "POST") {
    out = (Array.isArray(body) ? body : [body]).map((given: Row) => {
      const at = new Date((clock += 1000)).toISOString();
      const twin = name === "task_drafts" ? tables[name].find((r) => r.task_id === given.task_id) : undefined;
      if (twin) return Object.assign(twin, given);
      const row = { id: randomUUID(), at, created_at: at, ...DEFAULTS[name]?.(), ...given };
      tables[name].push(row);
      return row;
    });
  }
  if (method === "PATCH") for (const r of out) Object.assign(r, body);
  if (method === "DELETE") tables[name] = tables[name].filter((r) => !out.includes(r));
  const [column, direction] = (url.searchParams.get("order") ?? "").split(".");
  if (column) {
    const compare = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));
    out = [...out].sort((a, b) => compare(a[column], b[column]) * (direction === "desc" ? -1 : 1));
  }
  const total = out.length;
  const from = Number(url.searchParams.get("offset") ?? 0);
  if (url.searchParams.get("limit")) out = out.slice(from, from + Number(url.searchParams.get("limit")));
  const single = (headers.get("accept") ?? "").includes("vnd.pgrst.object+json");
  if (single && out.length !== 1) return Response.json({ code: "PGRST116", details: `Results contain ${out.length} rows`, message: "no single row" }, { status: 406 });
  return Response.json(single ? out[0] : out, { status: method === "POST" ? 201 : 200, headers: { "content-range": `0-${out.length}/${total}` } });
}
