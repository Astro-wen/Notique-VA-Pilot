/**
 * What is certainly wrong in a text the model wrote. Nothing here invents: a word that cannot be true is taken out, or
 * the note is marked for the VA to look at closely, or it is left as it is. Pure functions, so they can be tested.
 */

/** Below 0.6 a note says "Check closely" in Verify, and nobody can approve it as it stands. */
export const CLOSELY = 0.5;

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const YEAR = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = WEEK.join("|");
const MONTH = YEAR.join("|");
const DATE = new RegExp(`(?:\\b(${DAY})(?:\\s+(?:morning|afternoon|evening|night))?,?\\s+)?\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!,\\d)(?:,?\\s+(\\d{4})\\b)?`, "g");
/** A weekday that stands for one day. Not "every Friday", "Saturday mornings", "Monday to Friday", or a "next Tuesday" that the note keeps as said. */
const ONE_DAY = new RegExp(`(?<!\\b(?:next|every|each|any|most|Black|Good|Cyber|Easter)\\s)(?<!\\b(?:${DAY})\\s+(?:to|through)\\s)\\b(${DAY})\\b(?!\\s+(?:to|through)\\s+(?:${DAY})\\b|(?:\\s+(?:and|or)\\s+(?:${DAY}))?\\s+(?:mornings|afternoons|evenings|nights)\\b)`, "g");
const PASSING = /\b(?:tomorrow|tonight|today|this\s+(?:morning|afternoon|evening|weekend))\b/i;

const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd) + n * 86400000).toISOString().slice(0, 10);
const weekday = (ymd: string) => WEEK[new Date(`${ymd}T00:00:00Z`).getUTCDay()];

/** The days a written date can mean, seen from the day of the conversation: less than a year away on either side. */
function daysOf(m: RegExpMatchArray, said: string): string[] {
  const rest = `${String(YEAR.indexOf(m[2]) + 1).padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  const from = Number(said.slice(0, 4));
  return (m[4] ? [Number(m[4])] : [from - 1, from, from + 1])
    .map((y) => `${y}-${rest}`)
    .filter((d) => Number.isFinite(Date.parse(d)) && (m[4] || (d >= addDays(said, -330) && d <= addDays(said, 330))));
}

/**
 * True when a text names a day that cannot be right or that nobody can place later: "Wednesday, December 17" when that
 * is a Thursday, "on Thursday" with no date, "tomorrow". stored is the day the note carries, which is shown beside it,
 * so a "Monday" that is that day can be placed. No day is read out of a sentence here and none is written into one.
 */
export function daysInDoubt(text: string, said: string, stored: string | null): boolean {
  const dates = [...text.matchAll(DATE)];
  for (const m of dates) {
    const days = daysOf(m, said);
    if (m[1] && days.length && !days.some((d) => weekday(d) === m[1])) return true;
  }
  // Beside a date, "since Tom has to work Saturday" can be placed.
  if (dates.length) return false;
  return [...text.matchAll(ONE_DAY)].some((m) => !stored || m[1] !== weekday(stored)) || (!stored && PASSING.test(text));
}

/** "Said on Wednesday, December 17" when the conversation was on Thursday, December 17: the date is certain, so the weekday goes. */
export function saidOn(text: string, said: string): string {
  return text.replace(new RegExp(`(\\bsaid on )(${DAY}),?\\s+((${MONTH})\\s+(\\d{1,2}))\\b`, "gi"), (all, lead: string, day: string, date: string, month: string, n: string) => {
    const same = YEAR.findIndex((x) => x.toLowerCase() === month.toLowerCase()) + 1 === Number(said.slice(5, 7)) && Number(n) === Number(said.slice(8));
    return same && day.toLowerCase() !== weekday(said).toLowerCase() ? `${lead}${date}` : all;
  });
}

/** "To sign tonight, Friday, December 18" keeps the date alone, because "tonight" is wrong a day later. */
export const withoutPassing = (text: string) => text.replace(new RegExp(`(?<=\\S\\s)(?:tonight|today|tomorrow),\\s+(?=(?:${DAY}),?\\s+(?:${MONTH})\\s+\\d)`, "g"), "");

const money = (text: string) =>
  [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million)?\b/gi)].map((m) => Math.round(Number(m[1].replace(/,/g, "")) * (/^(?:k|thousand)$/i.test(m[2] ?? "") ? 1e3 : m[2] ? 1e6 : 1)));

/**
 * True when a note names an amount that stands nowhere in what the model was given and is the sum or the difference of
 * two that do: $489,000 out of "$472,000" and "$17,000 under the list price". It may be right, and nobody said it.
 */
export function workedOut(statement: string, given: string): boolean {
  const said = money(given);
  // "Asking 415", "over 400k": said without the dollar sign.
  const plain = new Set([...said, ...[...given.matchAll(/\d[\d,]*(?:\.\d+)?/g)].flatMap((m) => { const n = Number(m[0].replace(/,/g, "")); return [n, n * 1e3, n * 1e6].map(Math.round); })]);
  return money(statement).some((n) => !plain.has(n) && said.some((a) => said.some((b) => a !== b && (a + b === n || a - b === n))));
}

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Takes the client's last name off somebody else who was only ever called by a first name: the sister Adaeze of
 * Priscilla Okafor is not "Adaeze Okafor" because nobody said so. people are the subjects of the notes about people.
 */
export function withoutGuessedNames(people: string[], client: string, given: string): (text: string) => string {
  const names = client.replace(/\([^)]*\)/g, " ").split(/[^\p{L}'’-]+/u).filter((w) => /^\p{Lu}/u.test(w));
  const last = names.length > 1 ? names[names.length - 1] : null;
  if (!last) return (text) => text;
  const guessed = [...new Set(people.map((p) => /^(\p{Lu}[\p{L}-]+)(?=\s|$)/u.exec(p.trim())?.[1] ?? ""))].filter(
    (first) => first && !names.includes(first) && !/^(?:The|Mr|Mrs|Ms|Miss|Dr)$/.test(first) && new RegExp(`(?<!\\p{L})${esc(first)}(?!\\p{L})`, "u").test(given) && !new RegExp(`(?<!\\p{L})${esc(first)}[\\s._-]+(?:\\S+\\s+)?${esc(last)}`, "iu").test(given),
  );
  if (!guessed.length) return (text) => text;
  const pair = new RegExp(`(?<!\\p{L})(${guessed.map(esc).join("|")})\\s+${esc(last)}(?!\\p{L})`, "gu");
  return (text) => text.replace(pair, "$1");
}

/** True when a promise is filed under a name that is the client's: "Desmond" of Desmond Avery. Never when the User has that name too. */
export function ofClient(subject: unknown, client: string, user: string | null | undefined): boolean {
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}'’-]+/u).filter(Boolean);
  const [who, names] = [words(typeof subject === "string" ? subject : ""), words(client.replace(/\([^)]*\)/g, " "))];
  const first = words(user ?? "")[0];
  return who.length > 0 && names.includes(who[0]) && who[0] !== "and" && who.every((w) => names.includes(w)) && !(first && names.includes(first));
}

/** A title that asks for the words of a message, which the User then sends. */
const A_MESSAGE = /^(?:Draft|Write|Prepare|Compose)\b.*\b(?:request|booking|email|message|text|letter|note|reply)\b/i;

/** "Book the photographer for Thursday" under "Draft the photographer booking request" is what the message asks for. */
export const askedFor = (title: string, description: string) =>
  A_MESSAGE.test(title) ? description.replace(/^(Book|Schedule|Reserve)(?=\s+(?:the|a|an|her|his|their|two|three)\s)/, (verb) => `Ask to ${verb.toLowerCase()}`) : description;

/** The same title over a text that begins with "Email Beth", "Call the lender": then the text is not only what the message says. */
export const ordersContact = (title: string, description: string) =>
  A_MESSAGE.test(title) && /^(?:Call|Phone|Email|Text|Message|Contact|Notify)\s+(?!(?:to|message|draft|script|sheet|template|should|must|that)\b)[\p{L}]/u.test(description);

/** A draft without the name under research, and never with the name twice at its end. In doubt whether it is a message, the name stays. */
export function oneName(body: string, name: string | null | undefined, category: string, asked: { title: string; description: string; instructions?: string | null }): string {
  const first = name?.trim();
  if (!first) return body;
  const end = new RegExp(`\\n\\s*${esc(first)}\\s*$`);
  let text = body.trimEnd();
  while (end.test(text) && end.test(text.replace(end, ""))) text = text.replace(end, "").trimEnd();
  const message = /\b(?:e-?mail|text|SMS|message|letter|note|reply)\b/i.test(`${asked.title} ${asked.instructions ?? ""}`) || /\b(?:e-?mail|text|SMS|message)\b/i.test(asked.description) || /^[ \t]*(?:Subject:|(?:Hi|Hello|Dear|Good (?:morning|afternoon|evening))\b|\p{Lu}[\p{L}'’-]+(?: and \p{Lu}[\p{L}'’-]+)?,[ \t]*$)/mu.test(text);
  return !message && /^(?:Research|Listing shortlist|Comparison table)$/.test(category) ? text.replace(new RegExp(`\\n\\s*(?:Prepared by:?\\s+)?${esc(first)}\\s*$`), "").trimEnd() : text;
}

/** "[CONFIRM PREAPPROVAL LETTER]" becomes "[ADD: CONFIRM PREAPPROVAL LETTER]", and so does "[Repeat the four lines above ...]". Only that form is marked in the draft and holds back its delivery. */
export const asNotes = (body: string) => body.replace(/\[(?:CONFIRM|CHECK|VERIFY|INSERT|TBD):\s*(?=[^\][]{3,280}\](?!\())/gi, "[ADD: ").replace(/\[(?=(?:CONFIRM|CHECK|VERIFY|INSERT|FILL IN|TBD|REPEAT|Confirm|Check|Verify|Insert|Fill in|Repeat)\b)([^\][]{3,280})\](?!\()/g, "[ADD: $1]");

/** "Prepare a call sheet for the Friday call with Gwen" without its weekday: the day is stored and shown beside the title. */
export const withoutWeekday = (title: string) => title.replace(new RegExp(`\\bthe (?:${DAY}) (?=[a-z])`, "g"), "the ").replace(new RegExp(`(?<=\\s)(?:${DAY})['’]s (?=[a-z])`, "g"), "the ");

/** A message ends with her name. The company the model puts below it goes. */
export const endsWithHer = (body: string, name: string | null | undefined, company: string | null | undefined) => {
  const lines = body.trimEnd().split("\n");
  const above = lines.at(-2)?.trim();
  return company?.trim() && name && above && (above === name.trim() || above === name.trim().split(/\s+/)[0]) && lines.at(-1)!.trim() === company.trim() ? lines.slice(0, -1).join("\n") : body;
};

/** "Photos of 418 Juniper Lane on Tuesday at 2 PM at 418 Juniper Lane" names the house once in the sentence. */
export const onePlace = (text: string) => text.replace(/\b(\d+\s+(?:\p{Lu}[\p{L}.]*\s+){1,3}\p{Lu}\p{L}*)\b([^.?!\n[\]]*?)\s+at\s+\1\b/gu, "$1$2");

/** "Build a shortlist in Fairmont, up to $560,000" without the amount, which can change while the work is open. Only when the text below names it too. */
export const withoutAmount = (title: string, description: string) =>
  title.replace(/,?\s+(?:priced\s+)?(?:under|below|over|above|at|around|about|near|up\s+to|at\s+or\s+under)\s+(\$\d[\d,]*(?:\.\d+)?(?:\s?[kKmM]\b)?)(?=\s+(?:for|in|near|with)\b|\s*$)/g, (all, amount: string) => (description.includes(amount) ? "" : all));

/** The same sentence under two sections stands once, where its promise and its work are. */
export const onceEach = <T extends { section: string; statement: string; suggested_task: unknown }>(facts: T[]) =>
  facts.filter((f) => f.section === "next_steps" || f.suggested_task || !facts.some((g) => g.section === "next_steps" && g.statement === f.statement));

const PUBLIC = "(?:the\\s+)?(?:county|city|town|state|school|district|assessor|recorder)\\b";
/**
 * What is missing, without telling the assistant to reach somebody outside. "Confirm with Walter Brandt that the shed
 * stays" becomes "Whether the shed stays", and "(look it up or ask the listing office for it)" loses its last part.
 * "Confirm the showing on Saturday with Simone Achterberg" loses the name when people, the client and the notes about
 * people, holds it. The User herself and a public office may be asked.
 */
export function onlyMissing(gap: string, name: string | null | undefined, people = ""): string {
  const first = name?.trim().split(/\s+/)[0];
  const not = `(?!${PUBLIC}${first ? `|${esc(first)}(?!\\p{L})` : ""})`;
  const known = (who: string) => /^the\s/.test(who) || who.split(/\s+/).every((w) => w !== first && new RegExp(`(?<!\\p{L})${esc(w)}(?!\\p{L})`, "u").test(people));
  return gap
    // "Confirm that the home is listed with Doug Renfro" says something else, so no verb may stand in between.
    .replace(/^((?:Confirm|Check|Verify)\s+(?:the|each|her|his|their)\s+(?:(?!\b(?:is|are|was|were|be|has|have|had|can|will|listed|with)\b)[^;()])+?)\s+with\s+(the\s+(?:lender|clients?|buyers?|sellers?|photographer|inspector|listing\s+agent)|\p{Lu}[\p{L}-]+(?:\s+\p{Lu}[\p{L}-]+)?)(?=\s*(?:\(|[.,;]|$))/u, (all, thing: string, who: string) => (known(who) ? thing : all))
    // "Confirm the payoff with the lender or a current statement" keeps the statement.
    .replace(/^((?:Confirm|Check|Verify)\s[^;.]+?\swith)\s+the\s+(?:lender|clients?|buyers?|sellers?|photographer|inspector|listing\s+agent)\s+or\s+(?=(?:an?|the|public|county)\s)/, "$1 ")
    .replace(new RegExp(`^(?:Confirm|Check|Verify)\\s+with\\s+${not}[^.,;:()]{2,60}?\\s+(?:that|whether)\\s+(?=\\S)`, "u"), "Whether ")
    .replace(new RegExp(`(\\((?:look|find|check|see|search)\\b[^()]*?),?\\s+or\\s+(?:ask|call|email|text|contact)\\s+${not}[^(),;.]*(?=\\))`, "iu"), "$1");
}

/* ---------- What nobody said ---------- */

const COUNT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBER = `(?:\\d{1,2}(?:\\.\\d)?|${COUNT.slice(1).join("|")})`;
/** "three" and "3" are the same number. */
const bothWays = (n: string) => {
  const at = COUNT.indexOf(n.toLowerCase());
  return at > 0 ? `(?:${n}|${at})` : COUNT[Number(n)] ? `(?:${n}|${COUNT[Number(n)]})` : esc(n);
};
/** How each figure of a home is said, by the word the model writes. */
const FIGURES: Record<string, string> = { bed: "(?:bed|bd\\b|br\\b|\\d\\s?/\\s?\\d)", bath: "(?:bath|ba\\b|\\d\\s?/\\s?\\d)", story: "(?:stor(?:y|ies|ey)|level|floor|rambler|ranch|stairs)", car: "(?:car|garage)" };
const figureOf = (word: string) => Object.keys(FIGURES).find((k) => word.toLowerCase().startsWith(k)) as string;

/** Whether a number of bedrooms, baths, stories or cars stands in what was given, in any order: "three beds", "3BR", "How many bedrooms? Three". */
function figureSaid(n: string, word: string, given: string): boolean {
  const kind = FIGURES[figureOf(word)];
  const num = `(?<![\\d.$])${bothWays(n)}(?![\\d.])`;
  // "No stairs" and "a rambler" are a home of one story.
  if (figureOf(word) === "story" && /^(?:1|one)$/i.test(n) && /\bone[- ](?:level|floor)|\bsingle[- ](?:level|story|floor)|\brambler|\branch\b|\bstairs\b/i.test(given)) return true;
  return new RegExp(`${num}[^.\\n]{0,25}?${kind}|${kind}[^]{0,60}?${num}`, "i").test(given);
}

const LIMIT = new RegExp(`(?<=[\\p{L}\\d)])(,?)[ \\t]+(?:(?:ideally|preferably)\\s+)?(?:from|in|within|over|during|for(?:\\s+each\\s+of)?)\\s+(?:about\\s+)?the\\s+(?:(?:last|past|previous)\\s+(?:(${NUMBER}|\\d+|few|several|couple\\s+of)\\s+)?(day|week|month|year)s?|recent\\s+past)(?=[\\s.,;:)]|$)(,?)`, "giu");

/**
 * A text without what nobody said about a home and without a limit nobody set. "A three-bedroom house" is "a house"
 * when no line gives the bedrooms, and "three sales from the last six months" is "three sales" when nobody named the
 * six months. given is everything the model was told.
 */
export function onlySaid(text: string, given: string): string {
  let out = text.replace(LIMIT, (all, before: string, n: string | undefined, unit: string | undefined, after: string) => {
    const said = unit
      ? n && !/^(?:few|several|couple)/i.test(n) ? new RegExp(`\\b${bothWays(n)}[\\s-]+${unit}`, "i").test(given) : new RegExp(`\\b(?:last|past|recent|few|several|couple\\s+of)\\s+(?:\\w+\\s+)?${unit}`, "i").test(given)
      : /\brecent/i.test(given);
    return said ? all : before ? "" : after;
  });
  const adjective = new RegExp(`(\\ban?\\s+)?\\b(?:(${NUMBER})[- ](bedroom|bed|bathroom|bath|story|car)|(single[- ]family|detached|brick|ranch-style|waterfront|turnkey|move-in[- ]ready))(?:,[ \\t]+|[ \\t]+)(\\p{L})`, "giu");
  // Twice, for "a three-bedroom, two-bath house".
  for (let i = 0; i < 2; i += 1) out = out.replace(adjective, (all: string, lead: string | undefined, n: string | undefined, figure: string | undefined, kind: string | undefined, next: string) => {
    if (n && figure ? figureSaid(n, figure, given) : kind && new RegExp(kind.replace(/[- ]/g, "[- ]?"), "i").test(given)) return all;
    // "A" and "an" go by the word that stands behind them now, and a sentence still starts with a capital.
    if (lead) return `${lead[0]}${/[aeio]/i.test(next) ? "n" : ""} ${next}`;
    return /^\p{Lu}/u.test(all) ? next.toUpperCase() : next;
  });
  return out;
}

const ROOMS = new RegExp(`(?<![\\d.$])\\b(${NUMBER})\\s+(bedrooms?|bathrooms?|baths?)\\b(?!\\s*\\])`, "giu");
/** True when a text gives a number of bedrooms or baths that nobody said: "three bedrooms and two baths". */
export const roomsNobodySaid = (text: string, given: string) => [...text.matchAll(ROOMS)].some((m) => !figureSaid(m[1], m[2], given));

/** The same in a first draft: there the number becomes a gap that somebody has to fill in before it goes out. */
export function roomsToFill(body: string, given: string): string {
  const gap = (word: string) => `[ADD: number of ${/^bath/i.test(word) ? "bathrooms" : "bedrooms"}]`;
  return body
    .split(/(\[[^\]]*\])/)
    .map((part, i) => (i % 2 ? part : part
      .replace(ROOMS, (all, n: string, word: string) => (figureSaid(n, word, given) ? all : `${gap(word)} ${word}`))
      .replace(new RegExp(`\\b(bedrooms|bathrooms|baths)(:\\s*)(${NUMBER})(?=\\s*(?:$|[,;\\n]))`, "gim"), (all, word: string, colon: string, n: string) => (figureSaid(n, word, given) ? all : `${word}${colon}${gap(word)}`))))
    .join("");
}

/* ---------- Words a person reads ---------- */

/** "So the agent can send it" is "so Barbara can send it". Only where it is certainly the User: "the agent for 12 Elm St" and "ask whether the agent will share it" are somebody else. */
export function herName(text: string, first: string | null | undefined): string {
  if (!first) return text;
  const does = "(?:send|review|share|use|pick|choose|decide|text|email|call|pass|forward|give|show|recommend|quote|answer|talk|ask|meet|fill)";
  return text.replace(new RegExp(`(?<!\\b(?:whether|if|ask|asks|asking|that)\\s)\\b([Tt])he agent(?=\\s+(?:(?:can|could|may|will|wants?\\s+to|needs?\\s+to|has\\s+to|to)\\s+(?:then\\s+|also\\s+)?${does}\\b)|['’]s\\s+notes\\b)`, "g"), () => first);
}

const NOTES = "(?:(?:verified|given|known|client|deal)\\s+)*(?:facts?|notes?|(?:deal|client)\\s+profile|profile)";
const UNCHECKED = "(?:the\\s+|her\\s+)?(?:unverified|unchecked|AI)\\s+(?:AI\\s+)?notes\\b";
/** What is missing, in words for a person. "Pre-photo list: not in the facts" is "Pre-photo list: not known yet". */
export function plainly(text: string, first: string | null | undefined): string {
  return herName(text, first)
    .replace(new RegExp(`,?\\s+(?:since|as|because)\\s+(?:the\\s+${NOTES}\\s+(?:do|does)\\s*(?:not|n['’]t)|[^.;,]{0,60}\\bin\\s+the\\s+${NOTES})\\b[^.;,]*`, "gi"), "")
    .replace(new RegExp(`\\bnot\\s+(?:(?:given|stated|listed|named|mentioned|shown|included|provided)\\s+)?in\\s+(?:the|her|his)\\s+${NOTES}\\b`, "gi"), "not known yet")
    .replace(new RegExp(`(^|[.;]\\s+|\\(|:\\s+)the\\s+${NOTES}\\s+(?:do|does)\\s*(?:not|n['’]t)\\s+(?:say|give|state|name|include|mention|show|list|tell)\\s+(?=\\S)`, "gi"), (_, lead: string) => `${lead}${/[(:]/.test(lead) ? "not" : "Not"} known yet: `)
    // "Since it is recorded only in unverified notes" says that nobody has checked it. That is why it stands in the list.
    .replace(new RegExp(`,?\\s+(?:since|as|because)\\s+[^.;]{0,60}?\\b(?:in|from)\\s+${UNCHECKED}`, "gi"), "")
    .replace(new RegExp(`\\((?!unverified\\b[^()]*from)[^()]*\\b${UNCHECKED}[^()]*\\)`, "gi"), "(unverified)")
    .replace(new RegExp(`\\b(?:(is|are|was|were)\\s+(?:\\p{L}+\\s+){0,2}?(?:in|from)|(comes?)\\s+(?:only\\s+)?from)\\s+${UNCHECKED}`, "giu"), (_, be?: string, come?: string) => `${be ?? (/s$/i.test(come!) ? "is" : "are")} unverified`)
    .replace(new RegExp(`\\s+came\\s+from\\s+${UNCHECKED}`, "gi"), " are unverified")
    .replace(new RegExp(`(\\bunverified),?(?:\\s+and)?\\s+(?:are\\s+unverified|(?:came\\s+)?from\\s+${UNCHECKED})`, "gi"), "$1")
    .replace(new RegExp(`,?\\s+(?:in|from)\\s+${UNCHECKED}`, "gi"), "")
    // What the model was given has names no screen has.
    .replace(/\b(?:deal|client)\s+profile\b/gi, "client's notes")
    // The list is no form to fill: "Doug's email address: [ADD: Doug's email address]".
    .replace(/\s*:\s*\[ADD\b[^\]]*\](?=[.\s]*$)/, "")
    .trim();
}

/** Somebody outside has to answer it: "Carla Dunn must answer this", "Only Joan can say", "(Beth to answer)". */
const ANSWERS = "(?:answer|confirm|say|tell|decide|know)s?";

const words = (text: string) => [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\d/.test(w) || (w.length > 3 && !/^(?:whether|which|what|when|will|would|could|should|this|that|these|those|their|them|they|with|from|have|does|been|before|after|about|only|must|also|your|there|where|than|then|into|each|please)$/.test(w))).map((w) => w.slice(0, 5)))];

/**
 * What the assistant can check before the delivery. A point the text itself asks about goes, and so does one that only
 * somebody outside can answer. The User is not outside: name is hers.
 */
export function toCheck(gaps: string[], body: string, name: string | null | undefined): string[] {
  const her = name?.trim().split(/\s+/)[0];
  const not = her ? `(?!${esc(her)}(?!\\p{L}))` : "";
  const outside = `${not}(?:\\p{Lu}[\\p{L}'’-]+(?:\\s+(?:\\p{Lu}[\\p{L}'’-]+|and))*|[Tt]he(?:\\s+(?!public\\b|county\\b|city\\b|state\\b|listing\\s+page\\b)\\p{Ll}+){1,3}|[Ss]he|[Hh]e|[Tt]hey)`;
  const theirs = new RegExp(
    `\\b[Oo]nly\\s+${outside}\\s+(?:can|could|will|would|may)?\\s*${ANSWERS}\\b` +
      `|(?:^|[.;:(,]\\s*|\\b(?:which|so|and|but)\\s+)${outside}\\s+(?:must|has\\s+to|have\\s+to|needs?\\s+to|will\\s+have\\s+to|is\\s+asked\\s+to|are\\s+asked\\s+to|would|to)\\s+${ANSWERS}\\b`,
    "u",
  );
  // The sentences that ask, in a letter as well as on a call sheet.
  const asked = words(body.split(/(?<=[.?!])\s+|\n/).filter((s) => /\?/.test(s) || /^\W*(?:Please|Could|Can|Would|Ask|Whether|Let me know)\b/.test(s)).join(" "));
  return gaps.filter((gap) => {
    if (theirs.test(gap)) return false;
    const open = /^(?:Whether|If|Which|What|When|How|Who|Why)\b/.test(gap);
    const of = words(gap.replace(/\([^)]*\)/g, " "));
    return !of.length || !asked.length || of.filter((w) => asked.includes(w)).length / of.length < (open ? 0.6 : 0.85);
  });
}
