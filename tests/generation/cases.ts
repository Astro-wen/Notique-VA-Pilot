// What each conversation in conversations/ is, and what must hold for what the product makes of it.
// All people, addresses and figures are invented. Emails end in .example, phone numbers are 555 numbers.

export interface Case {
  file: string;
  client: string;
  /** What the card says before the conversation. "other" is "not known yet". */
  deal: "buyer" | "seller" | "other";
  source: "text_upload" | "recording" | "voice_memo" | "transcript_upload" | "note";
  eventType: "messages" | "meeting" | "debrief" | "note";
  title: string;
  /** When it was said, on the clock of the User. */
  at: string;
  /** Who added it. A note by the VA is the assistant's own. */
  by?: "va";
  /** Read as a picture of the messages instead of as text. */
  picture?: string;
  /** Comes after another conversation of the same client. */
  after?: string;
  /** The label of the User in the transcript, where she speaks. */
  speaks?: string;
  /** Every amount that was said and has to be kept. The only other ones allowed stand in the text with a dollar sign. */
  amounts: number[];
  /** Every day that was said, as a real day. Those in "must" have to be in the notes. No other day may appear. */
  must: string[];
  may?: string[];
  /** The User's own promises. day is null when none was said. said has to be in the note as well, such as an hour. */
  promises: { words: RegExp; day: string | null; said?: RegExp }[];
  requests?: { words: RegExp; day: string | null }[];
  /** Promises of the client, which never carry work. */
  theirs?: RegExp[];
  /** Agreements to meet, to show or to visit. They stand in the notes, and no ticket opens for one. */
  appointments?: RegExp[];
  /** What stayed open. */
  questions: RegExp[];
  risks?: RegExp[];
  decisions?: RegExp[];
  /** People who must have a note under people, and those the summary must name. */
  people: string[];
  summary: string[];
  /** Must not be anywhere in the notes. */
  never?: { words: RegExp; why: string; /** It may stand in the summary, which tells what happened. */ inSummary?: true }[];
  /** Nothing to do: no ticket, no suggestion, no question. */
  quiet?: boolean;
  /** The side the product has to find out when the card does not say. */
  finds?: "buyer" | "seller" | "other";
  /** Earlier notes that this conversation answers, and earlier work that keeps its one ticket. */
  settles?: RegExp[];
  keeps?: { words: RegExp; day: string };
}

export const CASES: Case[] = [
  {
    file: "01-texts-with-a-buyer", client: "Owen and Leah Pratt", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Owen", at: "2026-12-15T16:10:00-07:00", speaks: "Marian",
    amounts: [685000], must: ["2026-12-17"], promises: [{ words: /disclosure|water/i, day: "2026-12-17" }],
    questions: [/fence/i], risks: [/damp|basement|water/i], people: ["Owen", "Leah"], summary: ["Owen"],
  },
  {
    file: "02-call-with-a-seller", client: "Gwen Castellano", deal: "other", finds: "seller", source: "recording", eventType: "meeting", title: "Call with Gwen", at: "2026-12-16T10:30:00-07:00", speaks: "Speaker A",
    amounts: [212000, 540000, 525000], must: ["2026-12-18", "2027-03-01"], may: ["2026-12-17"], promises: [{ words: /net sheet/i, day: "2026-12-18" }], theirs: [/receipt/i],
    questions: [/permit/i], risks: [/Ray|spring/i], people: ["Gwen", "Ray"], summary: ["Gwen"],
  },
  {
    file: "03-voice-memo-alone", client: "Theo Lindqvist", deal: "buyer", source: "voice_memo", eventType: "debrief", title: "Voice memo about Theo", at: "2026-12-17T17:40:00-07:00", speaks: "Speaker A",
    amounts: [410000, 395000, 420000], must: ["2026-12-18", "2026-12-21"], promises: [{ words: /inspector/i, day: "2026-12-18", said: /evening/i }], requests: [{ words: /tax/i, day: "2026-12-21" }],
    questions: [/furnace/i], people: ["Theo"], summary: ["Theo"],
  },
  {
    file: "04-email-thread", client: "Priscilla Okafor", deal: "seller", source: "transcript_upload", eventType: "meeting", title: "Emails with Priscilla", at: "2026-12-14T11:45:00-07:00",
    amounts: [], must: ["2026-12-16", "2026-12-17"], promises: [{ words: /description/i, day: "2026-12-16" }],
    questions: [/washer/i], people: ["Priscilla", "Adaeze", "Emeka"], summary: ["Priscilla"],
  },
  {
    file: "05-two-buyers-and-another-client", client: "Hollis and June Barrett", deal: "buyer", source: "text_upload", eventType: "messages", title: "Group text with Hollis and June", at: "2026-12-17T19:05:00-07:00", speaks: "Marian",
    amounts: [560000], must: ["2026-12-22"], promises: [{ words: /shortlist|list/i, day: "2026-12-22" }],
    questions: [/next weekend/i], risks: [/highway|Tamarind/i], people: ["Hollis", "June"], summary: ["Hollis", "June"],
    never: [{ words: /Delgado/i, why: "another client is on this card" }, { words: /1,150,000|1\.15/, why: "another client's price is on this card" }, { words: /extension|agreement expires/i, why: "another client's paper is on this card" }],
  },
  {
    file: "06-turn-of-the-year", client: "Desmond Avery", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Desmond", at: "2026-12-30T15:20:00-07:00", speaks: "Marian",
    amounts: [448000, 9500], must: ["2027-01-02", "2027-01-04", "2027-01-08", "2027-01-22", "2027-01-29"], promises: [{ words: /checklist|dates/i, day: "2027-01-02" }, { words: /lock/i, day: null }],
    theirs: [/earnest|wire/i], questions: [], people: ["Yolanda"], summary: ["Desmond"],
  },
  {
    file: "07-by-noon", client: "Ingrid Solano", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Ingrid", at: "2026-12-22T09:15:00-07:00", speaks: "Marian",
    amounts: [329000, 344500, 40000], must: ["2026-12-23"], promises: [{ words: /compar/i, day: "2026-12-23", said: /noon|12(?::00)? ?PM/i }],
    questions: [], people: ["Ingrid", "brother"], summary: ["Ingrid"],
  },
  {
    file: "08-seller-and-a-counter-offer", client: "Walter Brandt", deal: "seller", source: "text_upload", eventType: "messages", title: "Texts with Walter", at: "2026-12-18T13:00:00-07:00", speaks: "Marian",
    amounts: [472000, 6000, 482000], must: ["2026-12-18", "2026-12-20", "2027-02-12"], promises: [{ words: /counter/i, day: "2026-12-18" }],
    questions: [], decisions: [/482,000/], people: ["Walter"], summary: ["Walter"], never: [{ words: /\b(?:keep(?:s|ing)?|tak(?:es|ing)) the shed\b(?! with the house)/i, why: "the shed stays with the house" }],
  },
  {
    file: "09-listing-agent-and-lender", client: "Camille Ferris", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Camille", at: "2026-12-19T10:05:00-07:00", speaks: "Marian",
    amounts: [598000, 610000], must: ["2026-12-20", "2026-12-21"], promises: [{ words: /showing|Doug|listing agent|see /i, day: "2026-12-20" }, { words: /letter/i, day: "2026-12-21" }],
    questions: [], people: ["Doug", "Beth"], summary: ["Camille"],
  },
  {
    file: "10-nothing-to-do", client: "Bettina Kowalski", deal: "other", finds: "other", source: "text_upload", eventType: "messages", title: "Texts with Bettina", at: "2026-12-22T14:30:00-07:00",
    amounts: [], must: [], promises: [], questions: [], people: [], summary: [], quiet: true,
  },
  {
    file: "11-in-a-hurry", client: "Rory Maddox", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Rory", at: "2026-12-21T08:02:00-07:00", speaks: "Marian",
    amounts: [415000, 400000], must: ["2026-12-24"], promises: [{ words: /comp|sales/i, day: "2026-12-24" }],
    questions: [/HOA/i], people: ["Rory"], summary: ["Rory"], never: [{ words: /birchwod/i, why: "a typo was kept that the client corrected" }],
  },
  {
    file: "12-the-day-moves", client: "Owen and Leah Pratt", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Owen again", at: "2026-12-16T18:20:00-07:00", speaks: "Marian", after: "01-texts-with-a-buyer",
    amounts: [700000], must: ["2026-12-18"], promises: [{ words: /disclosure|water/i, day: "2026-12-18" }],
    questions: [], people: [], summary: ["Owen"], settles: [/fence/i, /685,000/], keeps: { words: /disclosure|water/i, day: "2026-12-18" },
    never: [{ words: /December 17/, why: "the day that no longer holds is told again", inSummary: true }],
  },
  {
    file: "13-note-by-the-assistant", client: "Theo Lindqvist", deal: "buyer", source: "note", eventType: "note", title: "", at: "2026-12-18T11:00:00-07:00", by: "va", after: "03-voice-memo-alone",
    amounts: [398000], must: ["2026-12-21", "2026-12-22"], promises: [{ words: /offer/i, day: "2026-12-21" }], requests: [{ words: /HOA/i, day: "2026-12-22" }],
    questions: [], people: ["Anders"], summary: [], never: [{ words: /\bassistant\b/i, why: "a note never names the assistant" }],
  },
  {
    file: "14-screenshot", client: "Simone Achterberg", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Simone", at: "2026-12-18T15:30:00-07:00", picture: "14-screenshot.png",
    amounts: [389900], must: ["2026-12-19"], promises: [{ words: /budget/i, day: "2026-12-19" }],
    questions: [], risks: [/dues/i], people: ["Simone"], summary: ["Simone"],
  },
  {
    file: "15-a-showing-agreed", client: "Nadine Kerr", deal: "buyer", source: "text_upload", eventType: "messages", title: "Texts with Nadine", at: "2026-12-17T14:10:00-07:00", speaks: "Marian",
    amounts: [340000, 329000], must: ["2026-12-18", "2026-12-19"], promises: [{ words: /four/i, day: "2026-12-18", said: /noon/i }], appointments: [/Larkspur/i],
    questions: [], people: ["Nadine"], summary: ["Nadine"],
  },
  {
    file: "16-seller-with-a-leak", client: "Harlan Voss", deal: "seller", source: "recording", eventType: "meeting", title: "First visit with Harlan", at: "2026-12-16T09:00:00-07:00", speaks: "Marian",
    amounts: [], must: ["2026-12-21"], promises: [{ words: /stager/i, day: null }, { words: /plumb/i, day: null }, { words: /sales|sold/i, day: "2026-12-21" }],
    questions: [], risks: [], people: ["Harlan"], summary: ["Harlan"],
  },
];
