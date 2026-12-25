/**
 * The one phone number the client gave in a conversation, to be offered beside "Add phone". It is never saved by itself.
 * A wrong number would tie somebody else's texts to this client, so in doubt there is no offer.
 */
import { db } from "./supabase";
import { MAX_CONTACTS_PER_PROJECT } from "./contacts";
import { logDetail } from "./log";
import { personNames } from "./mail/match";
import { normalizePhone } from "./notify";
import type { ClientContact, Project } from "@/lib/types";

export interface SaidLine {
  speaker: string;
  text: string;
}

export interface PhoneSources {
  clientName: string;
  userName: string;
  /** Every conversation of this client, line by line. */
  conversations: SaidLine[][];
  /** Verified notes that stand. */
  notes: string[];
  /** Notes that were declined or wait for an answer. A number in one of them is in doubt. */
  doubted: string[];
  /** The User's own number and the numbers saved on other clients. */
  taken: string[];
}

/** Stands for the client's name once the text is read, so a pattern never has to spell it. */
const HER = "\u00a7";
const NUMBER = /(?<![\d$#])(?:(?:\+?1[\s.-]*)?\(?[2-9]\d{2}\)?[\s.-]*[2-9]\d{2}[\s.-]*\d{4}|\+(?!1)\d[\d\s().-]{6,18}\d)(?!\d)/g;

const PHONE = "(?:cell ?phone|phone number|cell number|mobile number|cell|mobile|phone|number)";
const OWN = `(?:(?:new|best|direct|personal|own|main)\\s+)*${PHONE}`;
/** What may stand between the words and the number. */
const LINK = "(?:\\s*(?:[:,=(-]|\\b(?:is|at|on)\\b|['’]s\\b))*\\s*$";
const re = (source: string) => new RegExp(source, "iu");

/** Said by the client: "my cell is", "best number for me is", "call me at". */
const MINE = re(`(?:(?<!\\b(?:is|was|isn['’]t)\\s)\\bmy\\s+${OWN}|\\b${PHONE}\\s+(?:for|to\\s+(?:reach|call|text|get))\\s+me|\\b(?:call|text|reach|get|ring|phone)\\s+me(?:\\s+(?:back|directly|anytime))?)${LINK}`);
/** Said about the client by name: "Walter's cell is", "call Walter at". "Give me a call, Walter, at" is said to the client. */
const HERS = re(`(?:${HER}(?:['’]s)?\\s+${OWN}|\\b${PHONE}\\s+(?:for|to\\s+(?:reach|call|text|get))\\s+${HER}|(?<!\\ba\\s)\\b(?:call|text|reach)\\s+${HER}\\s+(?:at|on)|${HER}\\s+(?:is\\s+(?:best\\s+)?reach(?:ed|able)|can\\s+be\\s+reached))${LINK}`);
/** A note about the client: "Walter Nance: buyer, best reached at", "Walter Nance: his cell is". */
const NOTED = re(`^\\W*${HER}:(?:.*(?:\\breach(?:ed|able)|\\b(?:his|her|their)\\s+${OWN})|\\s*${PHONE})?${LINK}`);
/** The end of an email: the client's name, then the number, on the same line or on the next. */
const SIGNED = re(`${HER}[\\s,|]*(?:(?:cell|mobile|phone|c|m)\\b[\\s.:]*)?$`);
/** Nothing in front of the number but "Cell:". */
const BARE = re("^\\W*(?:(?:cell|mobile|phone|c|m)\\b\\W*)?$");
const SAID_AFTER = re(`^[\\s,)]*(?:is|that['’]s|that is)\\s+my\\s+${OWN}\\b`);
/** "What is the best number for you?" and "What is your cell?" */
const ASKED = re(`(?:\\byour\\s+${OWN}|\\b${PHONE}\\s+(?:for|to\\s+(?:reach|call|text|get))\\s+you)\\b[^.?!'’]*\\?\\s*$`);
const ANSWER = re("^\\W*(?:(?:yes|yeah|sure|it['’]?s|it is)\\W+)*$");

const DOUBT = re("\\b(?:old|former|previous|not|never|no longer|until|temporary|temporarily|for now|wrong|used to|disconnected|anymore|changed|instead|its|it['’]s|that['’]s)\\b|n['’]t\\b");
/** The words may be somebody else's: "Rick said call me at". */
const QUOTED = re("\\b(?:said|says|saying|wrote|writes|texted|told|voicemail|left\\s+(?:me\\s+)?a|sent\\s+(?:me|this)|forward(?:ed|ing)?)\\b|[\"“”]|:\\s*\\n");
const SOMEBODY = re(
  "\\b(?:lender|loan|bank|agent|realtor|broker|inspector|contractor|builder|roofer|plumber|electrician|handyman|painter|cleaner|stager|movers?|attorney|lawyer|escrow|title|officer|appraiser|photographer|assistant|office|work|fax|landlord|tenant|neighbou?r|husband|wife|spouse|partner|son|daughter|brother|sister|mom|mother|dad|father|parents?|cousin|aunt|uncle|friend|boss|guy|lady|company|hoa|manager|doctor|vet|school|listing)\\b",
);
/** A person who is not the client: "Priya Nair", "call Rick". */
const NAMED = /\b(?:[Cc]all|[Tt]ext|[Rr]each|[Aa]sk|[Cc]ontact)\s+\p{Lu}\p{Ll}+|\b\p{Lu}\p{Ll}+['’]s\s|\b\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+/u;
const DAYS = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\p{Ll}*\b/gu;
const NOBODY = /^(?:speaker|note|me|unknown|client|agent|caller)\b/i;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const whole = (name: string) => `(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`;

/** Puts HER where the client is named. A first name counts only while nobody else in the texts carries it. */
function naming(clientName: string, userName: string, texts: string[]): (text: string) => string {
  const full = personNames(clientName, []);
  if (!full.length && /^\p{L}+$/u.test(clientName.trim())) full.push(clientName.trim());
  const firsts = full.flatMap((known) => {
    const [first, ...rest] = known.split(" ");
    if (userName.trim().split(/\s+/)[0] === first) return [];
    const other = new RegExp(`(?<![\\p{L}\\p{N}])${escaped(first)}\\s+(\\p{Lu}[\\p{L}'’-]+)`, "gu");
    return texts.some((t) => [...t.matchAll(other)].some((m) => !rest.includes(m[1].replace(/['’]s$/, "")))) ? [] : [first];
  });
  const names = [...full, ...firsts].map(whole);
  if (!names.length) return (text) => text;
  const any = new RegExp(names.join("|"), "gu");
  return (text) => text.replaceAll(HER, " ").replace(any, HER);
}

/** The number to offer, as +14805550142, or null. */
export function phoneToOffer(from: PhoneSources): string | null {
  const taken = new Set(from.taken);
  const name = naming(from.clientName, from.userName, [...from.notes, ...from.conversations.flat().flatMap((l) => [l.speaker, l.text])]);
  const hers = new Set<string>();
  const others = new Set<string>();
  const unclear = new Set<string>();

  /** `by` is who said it: the client, a verified note, somebody known by name, or nobody we can tell. */
  function read(said: string, by: "client" | "note" | "named" | "nobody", asked: boolean) {
    const text = name(said);
    const about = by === "client" || by === "nobody" || text.includes(HER);
    const found = [...text.matchAll(NUMBER)].map((m) => ({ value: normalizePhone(m[0]), at: m.index, end: m.index + m[0].length }));
    found.forEach(({ value, at, end }, i) => {
      if (!value || taken.has(value)) return;
      // The sentence it stands in, up to the number before and the number after.
      const start = Math.max(i ? found[i - 1].end : 0, ...[...text.slice(0, at).matchAll(/[.!?]\s+|\n/g)].map((m) => m.index + m[0].length));
      const stop = text.slice(end).search(/[.!?](?:\s|$)|\n/);
      const next = found[i + 1]?.at ?? text.length;
      const before = text.slice(start, at);
      const after = text.slice(end, Math.min(next, stop < 0 ? text.length : end + stop));
      const asks = stop >= 0 && end + stop < next && text[end + stop] === "?";
      const line = BARE.test(before) ? text.slice(0, start).trimEnd().split("\n").at(-1) ?? "" : before;

      const answers = asked && ANSWER.test(text.slice(0, at));
      // The "it's" of "It's 480 555 0142" is no doubt.
      const doubt = (!answers && DOUBT.test(before)) || (DOUBT.test(after) && !SAID_AFTER.test(after)) || /^\s*(?:ext\b|x\s*\d|is\s+(?!my\b|best\b|good\b))/i.test(after);
      const sentence = text.slice(0, start).split(/[.!?]\s+(?=\S)/).at(-1) ?? "";
      const quoted = by === "client" && (QUOTED.test(before) || QUOTED.test(sentence));
      const third = SOMEBODY.test(before) || SOMEBODY.test(after.split(/\band\b/i)[0]);
      const sure =
        by === "client"
          ? MINE.test(before) || SAID_AFTER.test(after) || SIGNED.test(line) || answers || (!asks && HERS.test(before))
          : !asks && !/\bmy\b/i.test(before) && (HERS.test(before) || (by === "note" && NOTED.test(before)));
      if (sure && !third && !doubt && !quoted) hers.add(value);
      else if (SOMEBODY.test(line) || NAMED.test(line.replace(DAYS, "")) || (by === "named" && MINE.test(before))) others.add(value);
      else if (about) unclear.add(value);
    });
  }

  for (const lines of from.conversations) {
    // What one person says in a row is read as one text: a name on one line, the number on the next.
    const turns: SaidLine[] = [];
    for (const l of lines) {
      const last = turns.at(-1);
      if (last?.speaker === l.speaker) last.text += `\n${l.text}`;
      else turns.push({ ...l });
    }
    turns.forEach((turn, i) => {
      const speaker = turn.speaker.trim();
      const by = name(speaker) === HER ? "client" : NOBODY.test(speaker) ? "nobody" : "named";
      const question = turns[i - 1]?.text ?? "";
      read(turn.text, by, by === "client" && ASKED.test(question) && !SOMEBODY.test(question.split(/[.!?]\s+|\n/).at(-1) ?? ""));
    });
  }
  for (const note of from.notes) read(note, "note", false);
  for (const note of from.doubted) for (const m of note.matchAll(NUMBER)) others.add(normalizePhone(m[0]) ?? "");

  const [one, ...more] = hers;
  if (!one || more.length || others.has(one) || [...unclear].some((n) => n !== one)) return null;
  return one;
}

/** Enough to tell which conversations and notes hold a number. PHONE decides. */
const HOLDS_NUMBER = "[0-9]{3}[^0-9]{0,3}[0-9]{4}";
const PAGE = 1000;

/** The number to offer on this client's card. Null when it has a phone already, and whenever something cannot be read. */
export async function phoneOffer(project: Project, contacts: ClientContact[] | null): Promise<string | null> {
  if (!contacts || contacts.length >= MAX_CONTACTS_PER_PROJECT || contacts.some((c) => c.kind === "phone")) return null;
  try {
    const rows = async <T>(read: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> => {
      const res = await read;
      if (res.error) throw res.error;
      return (res.data ?? []) as T[];
    };
    const events = await rows<{ id: string; status: string; speaker_map: Record<string, string> | null }>(
      db().from("events").select("id,status,speaker_map").eq("project_id", project.id).in("status", ["submitted", "ready", "in_review"]),
    );
    if (!events.length) return null;
    const ids = events.map((e) => e.id);
    const checked = events.filter((e) => e.status === "submitted").map((e) => e.id);
    const [hits, notes] = await Promise.all([
      rows<{ event_id: string }>(db().from("transcript_lines").select("event_id").in("event_id", ids).filter("text", "match", HOLDS_NUMBER)),
      checked.length
        ? rows<{ statement: string; verdict: string; resolved_at: string | null }>(
            db().from("facts").select("statement,verdict,resolved_at").in("event_id", checked).in("verdict", ["approved", "edited", "declined", "insufficient"]).filter("statement", "match", HOLDS_NUMBER),
          )
        : [],
    ]);
    if (!hits.length && !notes.length) return null;

    const [owner, own, others, removed] = await Promise.all([
      rows<{ name: string }>(db().from("profiles").select("name").eq("id", project.agent_id)),
      rows<{ phone: string | null }>(db().from("contact_prefs").select("phone").eq("agent_id", project.agent_id)),
      rows<{ value: string }>(db().from("client_contacts").select("value").eq("agent_id", project.agent_id).eq("kind", "phone").neq("project_id", project.id)),
      // Somebody took a phone off this card. That was a decision, so nothing is offered again.
      rows<{ detail: { kind?: string } | null }>(db().from("audit_log").select("detail").eq("action", "project.contact.remove").eq("object_id", project.id)),
    ]);
    if (removed.some((r) => r.detail?.kind === "phone")) return null;

    const conversations: SaidLine[][] = [];
    for (const id of new Set(hits.map((h) => h.event_id))) {
      const names = events.find((e) => e.id === id)?.speaker_map ?? {};
      const lines: SaidLine[] = [];
      for (let at = 0; ; at += PAGE) {
        const page = await rows<SaidLine>(db().from("transcript_lines").select("speaker,text").eq("event_id", id).order("idx").range(at, at + PAGE - 1));
        lines.push(...page);
        if (page.length < PAGE) break;
      }
      conversations.push(lines.map((l) => ({ speaker: names[l.speaker] || l.speaker, text: l.text })));
    }
    const stands = (n: { verdict: string }) => n.verdict === "approved" || n.verdict === "edited";
    return phoneToOffer({
      clientName: project.client_name,
      userName: owner[0]?.name ?? "",
      conversations,
      notes: notes.filter((n) => stands(n) && !n.resolved_at).map((n) => n.statement),
      doubted: notes.filter((n) => !stands(n)).map((n) => n.statement),
      taken: [...own.map((o) => normalizePhone(o.phone ?? "")), ...others.map((o) => o.value)].filter((v): v is string => !!v),
    });
  } catch (err) {
    // The card opens without the offer.
    logDetail("phone offer", err);
    return null;
  }
}
