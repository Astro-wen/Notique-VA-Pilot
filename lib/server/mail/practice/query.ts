import { zonedInstant } from "../dates";
import type { PracticeMessage } from "./content";

export type Query = (message: PracticeMessage, context: { now: Date; tz: string }) => boolean;

export class QueryError extends Error {}

type Token =
  | { kind: "open" | "close" | "openAny" | "closeAny" | "or" | "not" }
  | { kind: "term"; operator: string | null; value: string };

const DAY_MS = 86400000;
const BREAKS = new Set(["(", ")", "{", "}"]);

function isSpace(c: string | undefined): boolean {
  return c !== undefined && /\s/.test(c);
}

/** Cuts a query into brackets, OR, minus signs and terms. A term is a word, a quoted phrase, or either after "name:". */
function tokens(query: string): Token[] {
  const out: Token[] = [];
  const n = query.length;
  let i = 0;
  while (i < n) {
    const c = query[i];
    if (isSpace(c)) {
      i += 1;
      continue;
    }
    if (c === "(" || c === ")" || c === "{" || c === "}") {
      out.push({ kind: c === "(" ? "open" : c === ")" ? "close" : c === "{" ? "openAny" : "closeAny" });
      i += 1;
      continue;
    }
    if (c === "-") {
      // A minus negates only when it touches what follows. On its own it means nothing, as in Gmail.
      const next = query[i + 1];
      if (next !== undefined && !isSpace(next) && next !== ")" && next !== "}") out.push({ kind: "not" });
      i += 1;
      continue;
    }

    // "name:" in front of a value. A name starts with a letter, so "10:30" stays a plain word.
    let operator: string | null = null;
    let j = i;
    while (j < n && /[A-Za-z0-9_]/.test(query[j])) j += 1;
    if (j > i && query[j] === ":" && /[A-Za-z]/.test(query[i])) {
      operator = query.slice(i, j).toLowerCase();
      i = j + 1;
      if (query[i] === "(" || query[i] === "{") {
        throw new QueryError(`Unsupported search operator: ${operator} with a group`);
      }
    }

    let value: string;
    if (query[i] === '"') {
      const end = query.indexOf('"', i + 1);
      value = query.slice(i + 1, end < 0 ? n : end);
      i = end < 0 ? n : end + 1;
      out.push({ kind: "term", operator, value });
      continue;
    }
    j = i;
    while (j < n && !isSpace(query[j]) && !BREAKS.has(query[j]) && query[j] !== '"') j += 1;
    value = query.slice(i, j);
    i = j;
    if (operator === null && value === "OR") out.push({ kind: "or" });
    // AND between two terms says what whitespace already says.
    else if (operator === null && value === "AND") continue;
    else out.push({ kind: "term", operator, value });
  }
  return out;
}

function party(p: { name: string; email: string }): string {
  return `${p.name} <${p.email}>`.toLowerCase();
}

function labelName(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, "_");
}

/** The start of a day named in a query, or the instant itself when the value is a time in epoch seconds. */
function dayStart(operator: string, value: string): (tz: string) => number {
  const day = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value);
  if (day) {
    const [year, month, date] = [Number(day[1]), Number(day[2]), Number(day[3])];
    if (month >= 1 && month <= 12 && date >= 1 && date <= 31) {
      // Midnight in the mailbox owner's time zone.
      return (tz) => zonedInstant(year, month, date, 0, 0, tz).getTime();
    }
  }
  if (/^\d{1,12}$/.test(value)) {
    const at = Number(value) * 1000;
    return () => at;
  }
  throw new QueryError(`Unsupported date for ${operator}: ${value.slice(0, 40)}`);
}

/** "2d", "3m" or "1y" as milliseconds. A month is 30 days. */
function span(operator: string, value: string): number {
  const m = /^(\d{1,5})([dmy])$/i.exec(value);
  if (!m) throw new QueryError(`Unsupported time span for ${operator}: ${value.slice(0, 40)}`);
  const unit = m[2].toLowerCase();
  return Number(m[1]) * (unit === "d" ? 1 : unit === "m" ? 30 : 365) * DAY_MS;
}

function term(operator: string | null, raw: string): Query {
  const value = raw.toLowerCase();
  if (operator === null) {
    // A plain word or phrase is looked for everywhere, as in Gmail.
    return (m) =>
      m.subject.toLowerCase().includes(value) ||
      m.body.toLowerCase().includes(value) ||
      [m.from, ...m.to, ...m.cc].some((p) => party(p).includes(value));
  }
  switch (operator) {
    case "from":
      return (m) => party(m.from).includes(value);
    case "to":
      return (m) => m.to.some((p) => party(p).includes(value));
    case "cc":
      return (m) => m.cc.some((p) => party(p).includes(value));
    case "bcc":
      // The practice mailbox has no hidden recipients.
      return () => false;
    case "subject":
      return (m) => m.subject.toLowerCase().includes(value);
    case "after":
    case "newer": {
      const start = dayStart(operator, raw);
      return (m, c) => m.at.getTime() >= start(c.tz);
    }
    case "before":
    case "older": {
      const start = dayStart(operator, raw);
      return (m, c) => m.at.getTime() < start(c.tz);
    }
    case "newer_than": {
      const ms = span(operator, raw);
      return (m, c) => m.at.getTime() > c.now.getTime() - ms;
    }
    case "older_than": {
      const ms = span(operator, raw);
      return (m, c) => m.at.getTime() < c.now.getTime() - ms;
    }
    case "in": {
      if (value === "anywhere") return () => true;
      const label = labelName(raw);
      return (m) => m.labelIds.includes(label);
    }
    case "is": {
      if (value === "unread") return (m) => m.labelIds.includes("UNREAD");
      if (value === "read") return (m) => !m.labelIds.includes("UNREAD");
      // Nothing here is starred, important or muted.
      return () => false;
    }
    case "label": {
      const label = labelName(raw);
      return (m) => m.labelIds.includes(label);
    }
    case "category": {
      const label = `CATEGORY_${labelName(raw)}`;
      return (m) => m.labelIds.includes(label);
    }
    case "has":
      // No attachments, stars or labels made by hand.
      return () => false;
    default:
      // Better an error than a silent wrong answer.
      throw new QueryError(`Unsupported search operator: ${operator}`);
  }
}

/** Compiles a Gmail query. Throws QueryError naming the operator when the query uses something this mailbox does not support. */
export function compileQuery(query: string): Query {
  const list = tokens(typeof query === "string" ? query : "");
  // An empty query matches everything.
  if (list.length === 0) return () => true;
  let at = 0;
  const peek = (): Token | undefined => list[at];

  function either(): Query {
    const options = [all()];
    while (peek()?.kind === "or") {
      at += 1;
      options.push(all());
    }
    return options.length === 1 ? options[0] : (m, c) => options.some((q) => q(m, c));
  }

  function all(): Query {
    const parts: Query[] = [];
    for (let t = peek(); t && t.kind !== "or" && t.kind !== "close" && t.kind !== "closeAny"; t = peek()) parts.push(unary());
    if (parts.length === 0) throw new QueryError("The search query is not complete.");
    return parts.length === 1 ? parts[0] : (m, c) => parts.every((q) => q(m, c));
  }

  function unary(): Query {
    if (peek()?.kind === "not") {
      at += 1;
      const inner = atom();
      return (m, c) => !inner(m, c);
    }
    return atom();
  }

  function atom(): Query {
    const t = peek();
    if (!t) throw new QueryError("The search query is not complete.");
    at += 1;
    if (t.kind === "term") return term(t.operator, t.value);
    if (t.kind === "open") {
      const inner = either();
      if (peek()?.kind !== "close") throw new QueryError("The search query has a bracket that is never closed.");
      at += 1;
      return inner;
    }
    if (t.kind === "openAny") {
      // Braces mean any one of the members.
      const members: Query[] = [];
      for (let next = peek(); next && next.kind !== "closeAny"; next = peek()) {
        if (next.kind === "or") {
          at += 1;
          continue;
        }
        members.push(unary());
      }
      if (peek()?.kind !== "closeAny") throw new QueryError("The search query has a bracket that is never closed.");
      at += 1;
      return (m, c) => members.some((q) => q(m, c));
    }
    throw new QueryError("The search query is not complete.");
  }

  const compiled = either();
  if (at < list.length) throw new QueryError("The search query has a bracket that was never opened.");
  return compiled;
}
