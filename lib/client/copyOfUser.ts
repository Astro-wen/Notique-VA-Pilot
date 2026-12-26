/**
 * The copy a User takes along: one zip with a folder for each client, holding Notes.txt and the files. The browser makes it,
 * so nothing big passes through the app server. The words come from adminExport in lib/server/leaving.ts.
 */
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { SECTIONS, type ClientContact, type Fact, type Project, type Task, type Watch } from "@/lib/types";
import { dayUnder, oldDay, phoneText, plainDate, projectLine, requestParts, SOURCE_LABEL, taskState, toLocalInput, wantedText } from "./format";

/** The User, and how many files each client has. */
export interface CopyList {
  name: string;
  timezone: string;
  clients: { id: string; files: number }[];
}

/** Everything of one client. */
export interface ClientCopy {
  project: Project;
  contacts: ClientContact[];
  /** What is checked and stands now. */
  notes: Fact[];
  /** What nobody has checked yet. */
  unchecked: Fact[];
  /** What the assistant asks the User about. */
  waiting: Fact[];
  /** What the User answered. */
  answered: Fact[];
  /** What is done or was replaced. */
  earlier: Fact[];
  /** unchecked: it still waits for its check. older: its summary was written before a correction of the User. */
  conversations: { title: string; source: string; occurred_at: string; summary: string | null; unchecked?: boolean; older?: boolean; lines: { speaker: string; text: string }[] }[];
  requests: (Task & { messages: { at: string; by: string | null; body: string }[] })[];
  /** What is watched for this client, as the User's own page says it. */
  watches: Pick<Watch, "condition" | "status" | "met_at">[];
  /** url is null for a file that is gone from storage. */
  files: (Saved & { url: string | null })[];
  links: (Saved & { url: string })[];
}

/** A file or a link, with the words written with it and the request it belongs to. */
interface Saved {
  name: string;
  note?: string | null;
  request?: string | null;
}

/** The card that holds the requests about no client. */
const OWN = "Other requests";

/** A name that every computer takes for a file or a folder, and that no other one in the same folder has. */
export function freeName(wanted: string, taken: Set<string>): string {
  const clean = wanted.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  const dot = clean.lastIndexOf(".");
  const end = dot > 0 && clean.length - dot <= 9 ? clean.slice(dot) : "";
  const start = (end ? clean.slice(0, dot) : clean).slice(0, 100).trim() || "File";
  let name = start + end;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${start} ${n}${end}`;
  taken.add(name.toLowerCase());
  return name;
}

const day = (iso: string, tz: string) => plainDate(toLocalInput(iso, tz).slice(0, 10));
const moment = (iso: string, tz: string) => `${day(iso, tz)}, ${new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso))}`;

/** What stands in Notes.txt. `missing`: the files that could not be fetched. */
export function notesText(c: ClientCopy, tz: string, missing: string[] = []): string {
  const parts: string[] = [];
  const part = (title: string, lines: string[]) => {
    if (lines.length) parts.push(`${title.toUpperCase()}\n\n${lines.join("\n")}`);
  };
  // A promise that still names the day it had says which one it is now, as on the page.
  const change = new Map(c.requests.map((t) => [t.origin_fact_id, requestParts(t.description).change]));
  const moved = (f: Fact) => !f.follow_up_condition && !!oldDay(f, change.get(f.id), tz);
  const note = (f: Fact, more: (string | null | undefined)[] = []) => {
    const said = f.event_occurred_at ? `Said ${day(f.event_occurred_at, tz)}` : null;
    const under = [dayUnder(f, tz, moved(f), plainDate) || null, said, f.changed_from ? `Before: ${f.changed_from}` : null, ...more].filter(Boolean) as string[];
    return [`- ${f.statement}`, ...under.map((l) => `  ${l}`)].join("\n");
  };

  const own = c.project.is_own;
  const who = [own ? "" : projectLine(c.project), ...c.contacts.map((k) => `${k.kind === "phone" ? phoneText(k.value) : k.value}${k.person ? ` (${k.person})` : ""}`)].filter(Boolean);
  parts.push([own ? OWN : c.project.client_name, ...who].join("\n"));

  for (const s of SECTIONS) part(s.label, c.notes.filter((f) => f.section === s.key).map((f) => note(f)));
  const talk = (f: Fact) => [f.answer?.question ? `Question: ${f.answer.question}` : f.question ? `Question: ${f.question}` : null, f.answer?.text ? `Answer: ${f.answer.text}` : null];
  part("Not checked yet", c.unchecked.map((f) => note(f, talk(f))));
  part("To confirm", c.waiting.map((f) => note(f, [f.question ? `Question: ${f.question}` : null])));
  part("Answered", c.answered.map((f) => note(f, [f.answer?.question ? `Question: ${f.answer.question}` : null, f.answer?.text ? `Answer: ${f.answer.text}` : null])));
  part("Earlier notes", c.earlier.map((f) => note(f, talk(f))));

  part("Watching for", c.watches.flatMap((w) => [`- ${w.condition}`, ...(w.status === "met" && w.met_at ? [`  Happened ${day(w.met_at, tz)}`] : [])]));

  part(
    "Requests",
    c.requests.map((t) =>
      [
        `- ${t.title}`,
        `  ${[taskState(t.status, "user", null, t.no_file).label, dayOf(t, tz)].filter(Boolean).join(" ")}`,
        ...(t.promised ? [`  ${wantedText({ ...t, eta_older: false }, plainDate(t.promised))}`] : ["in_progress", "waiting"].includes(t.status) ? [`  Sent ${day(t.assigned_at ?? t.created_at, tz)}`] : []),
        ...(t.description.trim() && t.description.trim() !== t.title.trim() ? [indent(t.description)] : []),
        ...t.messages.map((m) => `${`  ${moment(m.at, tz)}${m.by ? `, ${m.by}` : ""}`}\n${indent(m.body, 4)}`),
        "",
      ].join("\n"),
    ),
  );
  part(
    "Conversations",
    c.conversations.map((e) => [`${e.title}`, [SOURCE_LABEL[e.source], moment(e.occurred_at, tz)].filter(Boolean).join(", "), ...(e.summary ? ["", ...(e.unchecked ? ["Not checked yet"] : []), e.summary, ...(e.older ? ["Written before your correction."] : [])] : []), ...(e.lines.length ? ["", ...e.lines.map((l) => (l.speaker ? `${l.speaker}: ${l.text}` : l.text))] : []), "", ""].join("\n")),
  );
  part("Files", c.files.map((f) => [`- ${f.name}`, ...aboutFile(f)].join("\n")));
  part("Links", c.links.map((l) => [`- ${l.name}`, `  ${l.url}`, ...aboutFile(l)].join("\n")));
  part("Files that could not be added", missing.map((name) => `- ${name}`));
  // Windows opens it with the line ends it knows, and with the letters it has.
  return `\uFEFF${parts.map((p) => p.trimEnd()).join("\n\n\n")}\n`.replace(/\r?\n/g, "\r\n");
}

/** The day finished work was delivered, or a request nobody has begun was sent. */
function dayOf(t: Task, tz: string): string | null {
  const at = t.status === "delivered" ? t.delivered_at : t.status === "received" ? (t.assigned_at ?? t.created_at) : null;
  return at && day(at, tz);
}

const aboutFile = (f: Saved): string[] => [...(f.request ? [`  Request: ${f.request}`] : []), ...(f.note?.trim() ? [indent(f.note)] : [])];

const indent = (text: string, by = 2) => text.trim().split(/\r?\n/).map((l) => (l ? " ".repeat(by) + l : l)).join("\n");

/** The bytes of a file, tried twice. Null when it cannot be had. */
async function bytesOf(url: string | null): Promise<Uint8Array | null> {
  for (let i = 0; url && i < 2; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch {
      /* Tried once more, then named as missing. */
    }
  }
  return null;
}

/** Makes the zip. `read` gives one client, `onFile` hears of each file that is through. missing: how many files are not in it. */
export async function makeCopy(list: CopyList, read: (clientId: string) => Promise<ClientCopy>, onFile: (done: number) => void): Promise<{ zip: Blob; missing: number }> {
  const chunks: BlobPart[] = [];
  let broken: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) broken = err;
    else chunks.push(chunk as BlobPart);
  });
  const put = (entry: ZipDeflate | ZipPassThrough, bytes: Uint8Array) => {
    zip.add(entry);
    entry.push(bytes, true);
    if (broken) throw broken;
  };
  const folders = new Set<string>();
  let done = 0;
  let lost = 0;
  for (const { id } of list.clients) {
    const c = await read(id);
    // A client nobody wrote anything on still has a folder. The card for other requests has one only when there are some.
    if (c.project.is_own && !c.requests.length && !c.files.length && !c.conversations.length) continue;
    const folder = freeName(c.project.is_own ? OWN : c.project.client_name, folders);
    const names = new Set<string>();
    const missing: string[] = [];
    const saved: ClientCopy["files"] = [];
    // One after the other: a recording can be 50 MB, and all of them at once would not fit in memory.
    for (const f of c.files) {
      const bytes = await bytesOf(f.url);
      // Pictures, recordings and PDFs do not get smaller, so they go in as they are.
      if (bytes) {
        const name = freeName(f.name, names);
        put(new ZipPassThrough(`${folder}/Files/${name}`), bytes);
        saved.push({ ...f, name });
      } else missing.push([f.name, ...aboutFile(f)].join("\n"));
      onFile((done += 1));
    }
    lost += missing.length;
    put(new ZipDeflate(`${folder}/Notes.txt`), strToU8(notesText({ ...c, files: saved }, list.timezone, missing)));
  }
  zip.end();
  if (broken) throw broken;
  return { zip: new Blob(chunks, { type: "application/zip" }), missing: lost };
}
