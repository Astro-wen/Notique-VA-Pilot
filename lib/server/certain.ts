/**
 * What is certainly wrong in a text the model wrote. Nothing here invents: a word that cannot be true is taken out, or
 * the note is marked for the VA to look at closely, or it is left as it is. Pure functions, so they can be tested.
 */
import { longDay } from "./work";

/** Below 0.6 nobody can approve a note in Verify as it stands. It says "Check closely", as every note does that is not among the clear ones. */
export const CLOSELY = 0.5;

const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const YEAR = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = WEEK.join("|");
const MONTH = YEAR.join("|");
const DATE = new RegExp(`(?:\\b(${DAY})(?:\\s+(?:morning|afternoon|evening|night))?,?\\s+)?\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!,\\d)(?:,?\\s+(\\d{4})\\b)?`, "g");
/** A weekday that stands for one day. Not "every Friday", "a Friday closing", "Saturday mornings", "Monday to Friday", or a "next Tuesday" that the note keeps as said. */
const ONE_DAY = new RegExp(`(?<!\\b(?:next|every|each|any|most|an?|Black|Good|Cyber|Easter)\\s)(?<!\\b(?:${DAY})(?:\\s+(?:to|through)\\s|\\s?[-–]\\s?))\\b(${DAY})\\b(?!(?:\\s+(?:to|through)\\s+|\\s?[-–]\\s?)(?:${DAY})\\b|(?:(?:,|,?\\s+(?:and|or))\\s+(?:${DAY}))*\\s+(?:mornings|afternoons|evenings|nights)\\b)`, "g");
const PASSING = /\b(?:tomorrow|tonight|today|this\s+(?:morning|afternoon|evening|weekend))\b/i;

/** An hour behind a day, or nothing: "at one", ", at nine in the morning", "at 3:30 PM". */
const HOUR = "(?:,?\\s*(?:at|by)\\s+(?:about\\s+|around\\s+)?(?:\\d{1,2}(?::\\d{2})?|noon|midnight|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:[\\s-](?:thirty|fifteen|forty[\\s-]five))?(?:\\s*(?:[ap]\\.m\\.|[ap]m\\b)|\\s+o['’]clock)?)?(?:,?\\s*in\\s+the\\s+(?:morning|afternoon|evening))?";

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

/**
 * "Received since last Friday, December 19" when that is a Saturday: the weekday was said and the date worked out, so the
 * date goes. It stays when its number stands in given, what was said and noted, because then the weekday can be the mistake.
 */
export const withoutWrongDate = (text: string, said: string, given: string): string =>
  text.replace(DATE, (...m) => {
    const days = m[1] ? daysOf(m as unknown as RegExpMatchArray, said) : [];
    if (!days.length || days.some((d) => weekday(d) === m[1]) || new RegExp(`\\b0?${Number(m[3])}(?:st|nd|rd|th)?\\b`, "i").test(given)) return m[0];
    return m[0].replace(new RegExp(`,?\\s+(?:${MONTH})\\s.*$`), "");
  });

/**
 * "Which Friday is meant by next Friday. It could mean either January 2 or January 9." loses the sentence with the days
 * when none of them is a Friday: the VA would ask about two wrong days. today is the day the point was written.
 */
export function withoutWrongDays(point: string, today: string): string {
  const next = [...new Set([...point.matchAll(new RegExp(`\\bnext\\s+(${DAY})\\b`, "gi"))].map((m) => m[1].toLowerCase()))];
  if (next.length !== 1) return point;
  const kept = point.split(/(?<=[.?!])\s+(?=\p{Lu})/u).filter((sentence) => {
    if (!/\b(?:could|can|may|might|would)\s+(?:either\s+)?(?:mean|be)\b/i.test(sentence)) return true;
    // One that has its weekday beside it is the day the words were said.
    const days = [...sentence.matchAll(DATE)].filter((m) => !m[1]).map((m) => daysOf(m, today));
    return !days.length || days.some((d) => !d.length || d.some((x) => weekday(x).toLowerCase() === next[0]));
  });
  return kept.length ? kept.join(" ") : point;
}

/** "Said on Wednesday, December 17" when the conversation was on Thursday, December 17: the date is certain, so the weekday goes. */
export function saidOn(text: string, said: string): string {
  return text.replace(new RegExp(`(\\bsaid on )(${DAY}),?\\s+((${MONTH})\\s+(\\d{1,2}))\\b`, "gi"), (all, lead: string, day: string, date: string, month: string, n: string) => {
    const same = YEAR.findIndex((x) => x.toLowerCase() === month.toLowerCase()) + 1 === Number(said.slice(5, 7)) && Number(n) === Number(said.slice(8));
    return same && day.toLowerCase() !== weekday(said).toLowerCase() ? `${lead}${date}` : all;
  });
}

/**
 * "They saw 4412 Sunnyside Avenue on December 26" in the summary of a talk held that day, where a line only says "on Saturday":
 * then it is the weekday as it was said, which can be the one before. lines are what was said. Nothing changes when the date
 * was said, when a line about the same thing says today, or when no line with the weekday is about it.
 */
export function asDaySaid(text: string, said: string, lines: string[]): string {
  const [month, date, day] = [YEAR[Number(said.slice(5, 7)) - 1], Number(said.slice(8)), weekday(said)];
  if (lines.some((l) => new RegExp(`\\b(?:${date}(?:st|nd|rd|th)|${month.slice(0, 3)}[a-z]*\\.?\\s+${date}|${date}\\s+${month.slice(0, 3)}|${Number(said.slice(5, 7))}/0?${date})\\b`, "i").test(l))) return text;
  const on = lines.filter((l) => new RegExp(`(?<!\\bnext\\s+)\\b${day}\\b`, "i").test(l)).map(words);
  const today = lines.filter((l) => /\b(?:today|tonight|this\s+(?:morning|afternoon|evening)|just|now)\b/i.test(l)).map(words);
  const both = (a: string[], b: string[]) => a.filter((w) => b.includes(w)).length;
  return text
    .split(/(?<=[.!?]\s)/)
    .map((sentence) => {
      const about = words(sentence.replace(DATE, " "));
      if (!on.some((l) => both(about, l) > 1) || today.some((l) => both(about, l))) return sentence;
      return sentence.replace(DATE, (all, week: string | undefined, m: string, n: string, _year, at: number) =>
        m !== month || Number(n) !== date || (week && week !== day) || /\bsaid\s+on\s+$/i.test(sentence.slice(0, at)) ? all : week ? all.replace(new RegExp(`,?\\s+(?:${MONTH})\\s.*$`), "") : day);
    })
    .join("");
}

/**
 * "Which Friday does Denise mean by next Friday for the photos, said on Saturday, December 26?" names the two days instead:
 * "Does Denise mean Friday, January 1 or Friday, January 8 for the photos?" They are the first such day after the
 * conversation and the one a week later. Any other question only loses when it was said. Said on another day, it stays.
 * One that names no thing quotes the words, with their hour where lines, what the note cites, holds it: "\"Next Friday at one\": is that ...".
 */
export function whichDay(question: string, said: string, lines: string[] = []): string {
  const when = new RegExp(`,\\s+said\\s+on\\s+(?:(?:${DAY}),?\\s+)?(${MONTH})\\s+(\\d{1,2})(?:,?\\s+\\d{4})?(?=\\?$)`).exec(question);
  if (when && (YEAR.indexOf(when[1]) + 1 !== Number(said.slice(5, 7)) || Number(when[2]) !== Number(said.slice(8)))) return question;
  const text = when ? question.replace(when[0], "") : question;
  // What stands behind it stays: "Friday, January 1 is New Year's Day." Not where that names the days itself.
  const more = /^([^?]*\?)(\s+[^?]+)$/.exec(question);
  if (more && !/\b(?:could|can|may|might|mean[st]?|either|or)\b/i.test(more[2])) {
    const first = whichDay(more[1], said, lines);
    return first === more[1] ? question : `${first}${more[2]}`;
  }
  const m = new RegExp(`^Which\\s+(${DAY}|weekend)\\s+(?:is\\s+meant|(do|does|did)\\s+(\\S[^?]*?)\\s+mean)\\s+by\\s+next\\s+\\1(\\s+[^?]*)?\\?$`).exec(text);
  if (!m || new RegExp(`\\b(?:${MONTH})\\s+\\d`).test(m[4] ?? "")) return text;
  const first = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(said, n)).find((d) => weekday(d) === (m[1] === "weekend" ? "Saturday" : m[1])) as string;
  const [one, other] = [first, addDays(first, 7)].map((d) => `${m[1] === "weekend" ? "the weekend of " : ""}${longDay(d)}`);
  const rest = m[4]?.trim() ?? "";
  if (new RegExp(`^${HOUR}$`, "i").test(rest)) {
    const heard = rest ? null : new RegExp(`\\bnext\\s+${m[1]}(?=,?\\s+(?:at|by)\\b)(${HOUR})(?=\\s*(?:[.,?!]|$))`, "i").exec(lines.join("\n"))?.[1];
    return `"Next ${m[1]}${rest ? ` ${rest}` : (heard ?? "")}": is that ${one} or ${other}?`;
  }
  return `${m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1)} ${m[3]} mean` : "Is it"} ${one} or ${other}${m[4] ?? ""}?`;
}

/** The holidays that are always on the same date, as month and day. */
const HOLIDAYS: Record<string, string> = { "new year's day": "01-01", "new year's eve": "12-31", "new year's": "01-01", "christmas eve": "12-24", "christmas day": "12-25", christmas: "12-25", "the fourth of july": "07-04", "independence day": "07-04", juneteenth: "06-19" };

/** What a promise says before the day of its work: "Helen will show Teddy the house". Not "will offer Teddy", "will ask whether", "will send what Teddy wants". */
const DAY_OF_WORK = /\bwill\s+(?:(?:also|then)\s+)?(?!(?:offer|give|suggest|propose|tell|let|say|ask|confirm|check|see|find|try|keep|pick|choose|prefer|want)\b)\p{L}+\s+(?:(?!(?:that|whether|if|what|who|which|when|where|how)\b)[^\s.!?;]+\s+)*(?!(?:on|by|until|till|for|before|after|from|to|since|of|is|was|be|than|through|around|about|and|or|wants?|wanted|prefers?|likes?|needs?|chose|picked|suggested|proposed|offered|mentioned|said|says|means?|do)\b)[^\s.!?;,]*[^\s.!?;,'’](?<!['’]s)\s+$/iu;
const AND_NO_MORE = /^(?:[.,;!?]|$|\s+(?:at|by|around|about|if|when|once|after|before|because|so|in|with|while)\b)/i;

const ORDINAL = "\\w+teenth|(?:twenty|thirty)[\\s-]\\w+|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|twentieth|thirtieth|earlier|other";

/** True for a text that holds a date of the last four months, or a time stamp of another day: "[12/21/26, 2:30 PM]", "Dec 18", "Yesterday 2:30 PM". */
function ofAnotherDay(text: string, said: string): boolean {
  const [year, month, day] = said.split("-").map(Number);
  const past = (m: number, d: number) => [year, year - 1].some((y) => {
    const on = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return m > 0 && m < 13 && d < 32 && on < said && on >= addDays(said, -120);
  });
  const months = YEAR.map((m) => m.slice(0, 3)).join("|");
  const at = (name: string) => YEAR.findIndex((m) => m.startsWith(name)) + 1;
  return (
    [...text.matchAll(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](?:\d{4}|\d{2})(?![\d/-])/g)].some((m) => ![`${month}/${day}`, `${day}/${month}`].includes(`${Number(m[1])}/${Number(m[2])}`)) ||
    [...text.matchAll(/(?<!\d)(\d{4})[-/.年]\s?(\d{1,2})[-/.月]\s?(\d{1,2})(?!\d)/g)].some((m) => Number(m[2]) !== month || Number(m[3]) !== day) ||
    [...text.matchAll(/(?<![\d/.$])(\d{1,2})(?:\/|月\s?)(\d{1,2})(?![\d/])/g)].some((m) => past(Number(m[1]), Number(m[2]))) ||
    [...text.matchAll(new RegExp(`\\b(${months})[a-z]*\\.?\\s+(\\d{1,2})(?![\\d,]*\\d)`, "g"))].some((m) => past(at(m[1]), Number(m[2]))) ||
    [...text.matchAll(new RegExp(`(?<![\\d$.,:])(\\d{1,2})(?:st|nd|rd|th)?\\s+(${months})`, "g"))].some((m) => past(at(m[2]), Number(m[1]))) ||
    new RegExp(`(?:^|\\n)\\W*(?:Yesterday|(?:${WEEK.map((d) => d.slice(0, 3)).join("|")})[a-z]*)\\b[,\\s]*(?:at\\s+)?(?:\\d{1,2}:\\d{2}|(?=\\n|$))`, "i").test(text)
  );
}

/** Another day than the one a talk has settled on, or words that move it. Months stand with a day of theirs. */
const OTHER_DAY = new RegExp(
  `\\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|mon|tues?|wed|thu|thurs?|fri|today|tonight|tomorrow|tmrw?|tmw|weekends?|next\\s+week|this\\s+(?:one|coming)|instead|earlier|asap|as\\s+soon\\s+as\\s+possible|cancel\\p{L}*|postpon\\p{L}*|reschedul\\p{L}*|too\\s+(?:late|far)|(?:move|push|change|switch|bump)\\s+(?:it|that|this)|(?:days?|weeks?)\\s+(?:before|early|sooner|after|later)|one\\s+(?:coming|before)|(?:coming|closer|closest|nearer)\\s+one|the\\s+former|no,?\\s+wait|mid[\\s-]?week|next\\s+month|right\\s+away|immediately|upcoming|original|wrong|very\\s+next|same\\s+day|the\\s+day\\s+of|too\\s+long|(?:strike|take)\\s+that|(?:old|first)\\s+(?:date|day|plan)|weeks?\\s+(?:from\\s+now|away)|(?:wait|skip)\\s+(?:a|that|so)|(?:do|send|show|have|make)\\s+(?:it|that)\\s+(?:right\\s+)?now|end\\s+of\\s+(?:the|this)\\s+week|(?:with)?in\\s+(?:an?\\s+)?(?:few|couple\\s+of|\\d+|two|three|four|five|six|seven)\\s+days|(?:two|three|four|five|six|\\d+)\\s+days\\s+from|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[nñ]ana)(?!\\p{L})` +
    `|\\b(?:${YEAR.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|")}|Sept)\\.?\\s+(?:the\\s+)?(?:\\d{1,2}(?!\\d)|one\\b|first|second|third|\\p{L}+teenth|tenth|twent\\p{L}+|thirt\\p{L}+)|(?<!\\d)\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH}|Jan|Dec)\\b` +
    `|\\b\\d{1,2}(?:st|nd|rd|th)\\b(?!\\s+(?:floor|story|bed|bath|home|house|ave|st|street|pl|place)\\p{L}*)|(?<![\\d/-])\\d{1,2}[/-]\\d{1,2}(?![\\d/-])` +
    `|\\bthe\\s+(?:fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\\p{L}+teenth|twentieth|thirtieth|(?:twenty|thirty)[\\s-]\\p{L}+)(?!\\p{L})|(?<!\\b(?:is|was|after|over|for|enjoy|because\\s+of)\\s+)\\bthe\\s+holiday\\b` +
    `|\\bbefore\\s+(?:the\\s+)?(?:holidays?|new\\s+year|christmas)|\\b(?:(?:can|could|would)\\s+(?:you|we|i|he|she|they)|(?:do|make|get|have|need|want)\\s+(?:it|this|that))\\b.*\\bbefore\\b`, "iu");
/**
 * Words that refuse a day or ask for another without naming it: "Could we do it another day?", "That does not work for me",
 * "Two weeks out is better", "Before the open house." Too many only cost a question, too few a wrong day.
 */
const NOT_THAT_DAY = new RegExp(
  `(?<!\\p{L})(?:(?:an)?other\\s+(?:day|time|date|week|one)|(?:different|new)\\s+(?:day|time|date|week)|any\\s+(?:other\\s+)?(?:day|time)\\s+but|(?:some\\s?time|any\\s?time|some\\s+day)|better|rather|prefer\\p{L}*|hold\\s+off|too\\s+soon|as\\s+early|let\\s+me\\s+(?:check|ask|see|think|look)|get\\s+back\\s+to\\s+you\\s+(?:on|about)|(?:not|\\p{L}+n['’]?t|cannot)\\s+(?:\\p{L}+\\s+){0,3}?(?:works?|suits?|available|free|possible|ideal|happen(?:ing)?|then|that\\s+(?:day|one)|make\\s+(?:it|that)|do\\s+(?:it|that)|come|be\\s+(?:there|here|home|in\\s+town))` +
    `|(?:I|we)(?:['’](?:m|re|ll\\s+be)|\\s+(?:am|are|will\\s+be))\\s+(?:\\p{L}+\\s+)?(?:away|gone|busy|out\\s+of\\s+(?:town|state)|travell?ing|on\\s+(?:vacation|a\\s+trip))` +
    `|(?:(?:he|she|it|they)(?:['’](?:s|re)|\\s+(?:is|are))|\\p{L}+\\s+is)\\s+(?:\\p{L}+\\s+)?(?:away|busy|booked|out\\s+of\\s+town|on\\s+vacation)|(?:can['’]?t|cannot)(?=\\s*$)|(?:was|got|been|be)\\s+(?:moved|changed|pushed|switched)|swap|skip\\s+(?:it|that)|bad\\s+(?:day|time)|conflicts?|(?:so|that['’]?s|that\\s+is|bit|quite)\\s+late|(?:be|bit|little|do\\s+it|any)\\s+later|(?:be|anything|something|chance|time|slot|day)\\s+(?:of\\s+)?before|before(?=\\s*$)|(?:I|we)\\s+(?:have|need|will\\s+have)\\s+to\\s+(?:work|check|ask)|(?:I|we)\\s+have\\s+(?:\\p{L}+\\s+){1,3}(?:then|that\\s+day)|(?:I|we)(?:['’]m|['’]re|\\s+am|\\s+are)\\s+(?:at\\s+work|working)|(?:done|ready)\\s+by\\s+then|only\\s+(?:come|do|works?|comes)|weds|wedn|next\\s+wk|this\\s+wk|2mor+ow?|tomorow|tommorow|(?:the\\s+)?eve|(?:end\\s+of\\s+(?:the\\s+)?|this\\s+|by\\s+)year|year['’]?s?[\\s-]end|(?:of|in)\\s+the\\s+month` +
    `|weeks?\\s+(?:out|more|following|longer)|within\\s+(?:the|a)\\s+week|(?<!\\b(?:mov(?:e|es|ing)|out\\s+of)\\b.*)in\\s+(?:a|one|two|three|four|a\\s+(?:couple|few)\\s+of|a\\s+few|\\d+)\\s+(?:weeks?|wks?)|(?:one|week|day)\\s+(?:after|following)|the\\s+\\d{1,2}(?=\\s*(?:[,;)]|$)|\\s+(?:after|before|then|instead|works?|is)(?!\\p{L}))` +
    `|(?:moved|moving|pushed|changed|switched|bumped|shifted|move|push|switch|bump|shift)\\s+(?:it|that|this|the\\s+(?:day|date|time|visit|appointment|photos|inspection|showing))|after\\s+christmas|(?:do|make\\s+it|mid|early|late|later\\s+in|still\\s+in|some\\s?time\\s+in)[\\s-]+(?:${MONTH})|(?:${MONTH}|Jan|Dec)-\\d)(?!\\p{L})` +
    `|^later(?!\\p{L})|^(?:(?:maybe|and|or|just|right|not|only|any\\s?time|still)\\s+)*(?:before|by(?!\\s+the\\s+way)|after|within|until|till)(?!\\p{L})`, "iu");
/** What answers "Next Friday at one?" with no yes: "No.", "Maybe.", "I'm not sure", "We'll be in Hawaii". Only of the line right behind it, because later on it can answer anything. */
const NO_YES = /^\W*(?:(?:oh|and|so|well|hm+|uh|um|sorry|honestly|unfortunately)\W+)*(?:no(?:pe)?(?!\s+(?:problem|worries|issue))|nah|not|maybe|perhaps|possibly|(?:I|we)(?:['’]ll|\s+will)\s+(?:be\s+(?:in|at|on)|see|check|ask|have\s+to|need\s+to|let\s+you\s+know|get\s+back)|(?:I|we)(?:['’]m|['’]re|\s+am|\s+are)\s+not|(?:I|we)\s+(?:have|need|do\s?n['’]t|can\s?n?['’]?t|cannot|might|may\s+(?:be|have|not)))(?!\p{L})/iu;
/** One day of a work of its own: "The painter comes on Monday", "I'll email Curtis the gate code by Tuesday". The whole sentence, so nothing else stands in it. */
const ITS_DAY = `(?:(?:on|by|for)\\s+)?(?:(?:${DAY})|tomorrow|today|tonight|the\\s+\\d{1,2}(?:st|nd|rd|th)|(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?)`;
const TRADE = "(?:repair\\s?m[ae]n|glass\\s+m[ae]n|carpet\\s+(?:m[ae]n|people|guys?)|painters?|plumbers?|roofers?|electricians?|handym[ae]n|cleaners?|movers?|gardeners?|truck)";
const WORD = "(?!(?:new|other|next|days?|dates?|times?|change|crew|team|to|for|that|when|if|so|or|and|on|in|by|at|as|instead|with|over|out|up|down|off|here|there|it|its|we|is|are|be|come|comes|do)\\b)[\\w'’-]+";
/** "The address", "the gate code": not "the new day" and not "the crew to be there". */
const A_THING = `(?:the|an?|my|your|our)(?:\\s+${WORD}){1,3}`;
const OWN_WORK = [
  new RegExp(`^(?:(?:yes|and|so|well|good|okay|ok),?\\s+)*(?:the|my|our|his|her|their)\\s+${TRADE}\\s+(?:comes?|(?:is|are)\\s+(?:coming|booked|ordered|scheduled|due))\\s+${ITS_DAY}$`, "i"),
  // Only something written, by a day: "I'll text Dana to come Wednesday" and "I'll call and ask for Tuesday" move the visit itself.
  new RegExp(`^(?:(?:yes|and|so|well|good|okay|ok),?\\s+)*(?:I|we)(?:['’]ll|\\s+will)\\s+(?:email|text|mail)\\s+[^\\s,;:]+(?:\\s+and)?\\s+${A_THING}(?:\\s+and\\s+${A_THING})?\\s+by\\s+${ITS_DAY}$`, "i"),
  // "And I will call your lender Noe Kealoha on the 2nd": who is called and when, and nothing more.
  new RegExp(`^(?:(?:yes|and|so|well|good|okay|ok),?\\s+)*(?:I|we)(?:['’]ll|\\s+will)\\s+(?:email|text|call)(?:\\s+${WORD}){1,4}\\s+on\\s+(?:${DAY}|the\\s+\\d{1,2}(?:st|nd|rd|th))$`, "i"),
];
/** What a talk can set a day for that no painter and no email is. */
const A_VISIT = /\b(?:photo(?:s|graphs?|graphers?)?|pictures?|inspect(?:or|ion)s?|showings?|tour|(?:can|could|when|to|we)\s+(?:\p{L}+\s+){0,2}see|look\s+at|go\s+in)\b/iu;

/**
 * Whether the words behind "next Friday" leave it as it was settled: no other day in them, or only the day of a work that
 * is certainly another one. topic is what was said up to there, and next the line behind it. In doubt they do not, and then a person is asked.
 */
function leavesDay(behind: string, topic: string, next: string): boolean {
  const visit = A_VISIT.test(topic) && !new RegExp(`\\b${TRADE}\\b`, "i").test(topic);
  return behind.split(/(?<!\b(?:Dr|Mrs?|Ms|St|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec))[.!?](?:\s+|$)|\n/).every((sentence) => {
    const text = sentence.trim();
    if (NOT_THAT_DAY.test(text)) return false;
    if (!OTHER_DAY.test(text) && !/\b(?:Sat|Sun)\b/.test(text)) return true;
    if (new RegExp(`^we(?:\\s+close|['’]re\\s+closing)\\s+${ITS_DAY}$`, "i").test(text)) return !/\bclos/i.test(topic);
    if (!visit || A_VISIT.test(text)) return false;
    // "I'll email you the offer by Tuesday": the offer may be what is spoken of. Who gets it is no thing.
    const thing = weigh(text.replace(/\b(?:send|email|call|text|mail)\s+\S+/i, ""));
    return OWN_WORK[0].test(text) || ((OWN_WORK[1].test(text) || OWN_WORK[2].test(text)) && !weigh(`${topic}\n${next}`).some((w) => thing.includes(w)));
  });
}

/**
 * What a talk makes of "next Friday" where it rules the nearer Friday out right before: "This Friday is New Year's Day.
 * Next Friday at one?" is the later one. Only a weekday, only when a line says it plainly in the same line or at most two
 * before, and not when "this Friday" comes up once more. said is the day of the talk. Gives back a function that writes the
 * day into a text whose cited lines all mean it, and one that tells whether a question only asks for that day and wrote,
 * the texts the day is written into, say it. Anything behind it that could take the day back, and a talk that holds the
 * date of an earlier day, as a pasted chat does, leave it open: then a person is asked. So does another day behind it, but for one of a work of its own.
 */
export function laterDays(lines: string[], said: string, speakers: string[] = []): { write: (text: string, cited?: number[]) => string; answered: (question: string, cited: number[], wrote: string[]) => boolean } {
  const several = [...lines, ...speakers].some((text) => ofAnotherDay(text, said));
  const days = WEEK.filter((day) => day !== weekday(said)).map((day) => {
    const near = [1, 2, 3, 4, 5, 6].map((n) => addDays(said, n)).find((d) => weekday(d) === day) as string;
    const later = addDays(near, 7);
    const [short, holidays] = [`${day.slice(0, 3)}(?:${day.slice(3)})?\\b`, Object.keys(HOLIDAYS).join("|")];
    const THIS = `\\bthis\\s+(?:coming\\s+)?${short}`;
    const next = new RegExp(`(?<!\\bthe\\s+)\\bnext\\s+${short}`, "i");
    const out = new RegExp(
      `(?<!\\b(?:why|if|whether|or|it)\\s+)\\bnot\\s+(?:(?:on|by|for)\\s+)?${THIS}` +
        `|${THIS}(?:\\s+(?:is|will\\s+be)|['’]s)\\s+(?:(?:actually|also|already)\\s+)?(?:(${holidays})\\b(?!['’])|thanksgiving\\b|an?\\s+(?:\\w+\\s+)?holiday\\b|the\\s+holiday\\b|(?:out|off|no\\s+good)(?=\\s*(?:[.,;!]|$|\\s(?:so|because|since|for\\s+me)\\b)))` +
        `|${THIS}\\s+(?:does\\s*n['’]t|does\\s+not|wo\\s*n['’]t|will\\s+not)\\s+work\\b|\\b(?:can['’]t|cannot)\\s+(?:do|make)\\s+(?:it\\s+)?${THIS}` +
        `|${THIS},?\\s+every(?:body|one)(?:\\s+is|['’]s)\\s+(?:off|out|away|closed)\\s+for\\s+(?:the\\s+holiday|(${holidays}))(?=\\s*(?:[.;!]|$|,?\\s+so\\s+not\\b))`, "gi");
    /** Where the nearer day was last ruled out in a line, or -1. A holiday that is not on that day rules nothing out. */
    const ruled = (line: string) => {
      let at = -1;
      for (const m of line.replace(/’/g, "'").matchAll(out)) {
        const end = /[.!?](?:\s|$)/.exec(line.slice(m.index));
        const asks = end?.[0].startsWith("?") && !next.test(line.slice(m.index, m.index + end.index));
        const name = (m[1] ?? m[2])?.toLowerCase();
        if (!asks && (!name || near.endsWith(HOLIDAYS[name]))) at = m.index + m[0].length;
      }
      return at;
    };
    const holiday = Object.keys(HOLIDAYS).filter((name) => near.endsWith(HOLIDAYS[name])).join("|");
    const its = longDay(later).split(", ")[1].split(" ");
    /** "Next Friday" once more, or that very day: no other one. */
    const same = new RegExp(`\\bnext\\s+${short}|\\b(?:${short},?\\s+)?(?:${its[0].slice(0, 3)}[a-z]*\\.?\\s+${its[1]}(?:st|nd|rd|th)?(?!\\d)|the\\s+${its[1]}(?:st|nd|rd|th)\\b|${Number(later.slice(5, 7))}/${its[1]}(?![\\d/]))`, "gi");
    /** "Friday" alone, but not "next Friday" or "Friday the 8th". */
    const bare = `(?<!\\b(?:next|this|this\\s+coming)\\s+)\\b${short}(?!,?\\s+(?:${its[0].slice(0, 3)}[a-z]*\\.?\\s+${its[1]}\\b|the\\s+${its[1]}(?:st|nd|rd|th)\\b))`;
    /** What can take the day back, wherever it comes in the talk. */
    const back = new RegExp(`${bare}|${holiday ? `(?<!\\b(?:happy|after|enjoy|for|over)\\s+(?:the\\s+)?)\\b(?:${holiday.replace(/'/g, "['’]?")})\\b|` : ""}\\bthe\\s+(?:${ORDINAL})(?=\\s*(?:[.,;!?\\n]|$|\\s(?:one|of|is|it|works?|after|then|instead|day|date)\\b))|\\bthe\\s+${Number(near.slice(8))}(?:st|nd|rd|th)\\b|\\b${YEAR[Number(near.slice(5, 7)) - 1].slice(0, 3)}[a-z]*\\.?\\s+${Number(near.slice(8))}(?!\\d)|\\b${Number(near.slice(5, 7))}/0?${Number(near.slice(8))}\\b|\\bthis\\s+week\\b|\\bafter\\s+all\\b|\\bactually\\b|\\bsorry\\b|\\bsooner\\b|\\b(?:day|week)\\s+earlier\\b|\\bnever\\s?mind\\b|\\bscratch\\s+that\\b|\\bon\\s+second\\s+thought\\b|\\bchanged\\s+my\\s+mind\\b|\\bas\\s+(?:planned|before|it\\s+was)\\b|\\p{Script=Han}`, "iu");
    const sure = new Set<number>();
    lines.forEach((line, n) => {
      if (several || !next.test(line)) return;
      // Said once more: everything behind the first time was looked at there.
      if (sure.has(n - 1) || sure.has(n - 2)) return void sure.add(n);
      const from = [n, n - 1, n - 2].find((k) => k >= 0 && ruled(lines[k]) >= 0);
      if (from === undefined) return;
      const after = [lines[from].slice(Math.max(ruled(lines[from]), 0)), ...lines.slice(from + 1, n + 3)].join("\n");
      const behind = [line.replace(new RegExp(`^.*?${next.source}`, "is"), ""), ...lines.slice(n + 1)].join("\n");
      const again = [...after.matchAll(new RegExp(THIS, "gi"))].some((m) => ruled(after.slice(Math.max(0, m.index - 20), m.index + 60)) < 0);
      if (!again && !new RegExp(`\\b(?:${YEAR[Number(near.slice(5, 7)) - 1].slice(0, 3)}[a-z]*\\.?\\s+${Number(near.slice(8))}|the\\s+${Number(near.slice(8))}(?:st|nd|rd|th))\\b`, "i").test(after) && !back.test(behind) && !NO_YES.test(lines[n + 1] ?? "") && leavesDay(behind.replace(same, "that day").replace(new RegExp(THIS, "gi"), (all: string, at: number, whole: string) => (ruled(whole.slice(Math.max(0, at - 20), at + 60)) < 0 ? all : "that one")), lines.slice(Math.max(0, n - 3), n + 1).join("\n"), OTHER_DAY.test(lines[n + 1] ?? "") ? "" : lines[n + 1] ?? "")) sure.add(n);
    });
    const all = lines.flatMap((line, n) => (next.test(line) ? [n] : []));
    /** Every line that is cited and says it, or every one of the talk, means the later day. */
    const means = (cited?: number[]) => {
      const here = cited?.filter((n) => all.includes(n)) ?? [];
      const of = here.length ? here : all;
      return of.length > 0 && of.every((n) => sure.has(n));
    };
    return { day, near, later, means, next: new RegExp(`\\bnext\\s+${short}`, "i"), alone: new RegExp(bare, "i") };
  });
  return {
    write: (text, cited) =>
      days.reduce((now, { day, later, means }) => {
        // "Next Friday morning" is "Friday, January 8 in the morning".
        const words = new RegExp(`(?<!\\b(?:the|this|every|each|or|not)\\s+)\\bnext\\s+${day}\\b(\\s+(?:morning|afternoon|evening|night)\\b)?(?!['’]|(?:\\s+(?:morning|afternoon|evening|night)\\b)?,?\\s*(?:\\(|the\\s+\\d|(?:${MONTH})\\s))`, "gi");
        return means(cited) ? now.replace(words, (all: string, part: string | undefined, at: number) => `${DAY_OF_WORK.test(now.slice(0, at)) && AND_NO_MORE.test(now.slice(at + all.length)) ? "on " : /(?:^|[.!?]\s+)$/.test(now.slice(0, at)) && /^\s+\p{Lu}/u.test(now.slice(at + all.length)) ? "On " : ""}${longDay(later)}${part ? ` ${/night/i.test(part) ? "at" : "in the"} ${part.trim().toLowerCase()}` : ""}`) : now;
      }, text),
    answered: (question, cited, wrote) =>
      days.some(({ day, near, later, means, next, alone }) =>
        new RegExp(`^(?:Which\\s+${day}\\s+(?:is\\s+meant|(?:do|does|did)\\s+[^?]*?\\s+mean)\\s+by\\s+next\\s+${day}\\b|(?:Which\\s+${day}\\b|Is\\s+it\\b|(?:Do|Does|Did)\\s+[^?]*?\\s+mean\\b)(?=[^?]*\\b${longDay(near).split(", ")[1]}\\b)(?=[^?]*\\b${longDay(later).split(", ")[1]}\\b))[^?]*\\?(?:\\s+[^.?]*\\b(?:said|holiday|${Object.keys(HOLIDAYS).join("|")}|${longDay(near).split(", ")[1]})\\b[^.?]*\\.)*$`, "i").test(question) &&
        !/\band\s+(?:who|what|which|where|when|how|why|is|are|does|do|did|will|can|should)\b/i.test(question) &&
        // Asked about a line that says it, not about another Friday, and the day is told: in every text and in one at least.
        cited.some((n) => next.test(lines[n])) && !cited.some((n) => alone.test(lines[n])) && means(cited) &&
        !wrote.some((text) => next.test(text)) && wrote.some((text) => text.includes(longDay(later).split(", ")[1]))),
  };
}

/** "To sign tonight, Friday, December 18" keeps the date alone, because "tonight" is wrong a day later. So does "by Monday, Monday, December 21". */
export const withoutPassing = (text: string) => text.replace(new RegExp(`(?<=\\S\\s)(?:tonight|today|tomorrow),\\s+(?=(?:${DAY}),?\\s+(?:${MONTH})\\s+\\d)|\\b(${DAY}),\\s+(?=\\1,?\\s+(?:${MONTH})\\s+\\d)`, "g"), "");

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
    (first) => first && !names.includes(first) && !/^(?:The|Mr|Mrs|Ms|Miss|Dr)$/.test(first) && new RegExp(`(?<!\\p{L})${esc(first)}(?!\\p{L})`, "u").test(given) && !new RegExp(`(?<!\\p{L})${esc(first)}[\\s._-]+(?:(?:and|&)\\s+)?(?:\\S+\\s+)?${esc(last)}`, "iu").test(given),
  );
  if (!guessed.length) return (text) => text;
  const pair = new RegExp(`(?<!\\p{L})(${guessed.map(esc).join("|")})\\s+${esc(last)}(?!\\p{L})`, "gu");
  return (text) => text.replace(pair, "$1");
}

const PHONE = /(?<![\d$.,-])(?:\+?1[-. ])?(?:\(\d{3}\)\s?|\d{3}[-. ])\d{3}[-. ]\d{4}(?![\d-])|(?<![\d$.,/=_-])(?:\+?1[-. ]?)?[2-9]\d{2}[2-9]\d{6}(?![\d_-]|[.,\s]\d)/g;
const NO_PHONE = /\b(?:(?:NW)?MLS|parcel|APN|permit|policy|loan|account|claim|license|invoice|fax|tracking|routing|(?:order|case|file|reference|confirmation)\s+(?:number|no\b|#))(?:\b|(?<=#))(?!\s+(?:officer|manager|agent|adjuster|broker|specialist)\b)[^.!?(]{0,20}$/i;
/** Ten digits with nothing between them behind these are the number of a thing: "Parcel No. 2212345678", "listing 2212345678". */
const NO_BARE = /(?:\b(?:(?:NW)?MLS|parcel|escrow|ref(?:erence)?|order|case|file|PO|EIN|ID)\s*(?:(?:number|no\.?|id)\s*)?|\blisting\s*(?:(?:number|no\.?|id)\s*)?|#)[:#\s]*$/i;
const digits = (text: string) => text.replace(/\D/g, "").slice(-10);
/** The phone numbers in a text, as they stand there and where. The one place that tells what a phone number is. */
export const phonesIn = (text: string) => [...text.matchAll(PHONE)].filter((m) => !NO_PHONE.test(text.slice(0, m.index)) && !(/^\+?\d+$/.test(m[0]) && NO_BARE.test(text.slice(0, m.index)))).map((m) => ({ number: m[0], at: m.index }));

/** What stands directly before a number that the speaker gives as their own: "my cell is", "you can reach me at". Not "my lender's number is". */
const MY_OWN = /(?:\bmy\s+(?:(?:new|own|direct|personal|work|business|office|home|other|old|best|cell|mobile)\s+){0,2}(?:cell|mobile|number|phone|office|line|direct)(?:\s+(?:phone|number|line))?(?:['’]s|\s+(?:is|at|here))?|\b(?:reach|call|text|phone|ring|message|get|contact|try)\s+me(?:\s+(?!(?:about|after|before|when|once|if|or|and|for|with)\b)\p{Ll}+){0,2}?(?:\s+(?:at|on))?)\s*[,:]?\s*\(?$/iu;

/** Somebody other than the User between "my" or "me" and the number: a name, a role, "her". */
const SOMEBODY = /(?<![\p{L}\d])(?:he|she|they|him|them|her|his|their|husband|wife|spouse|partner|brother|sister|mother|father|mom|dad|son|daughter|cousin|friend|neighbou?r|colleague|boss|manager|assistant|photographer|stager|painter|roofer|plumber|electrician|handyman|cleaner|mover|notary|surveyor|realtor|banker|officer|accountant|guy|contact\s+at)(?=(?:['’]s|s)?(?!\p{L}))/iu;
/** Whether the User speaks of their own number: "my number is now", "Mark can call me any time, day or night, at". Not "my lender is Gail Moreno,", "Gail is my lender," or a number to ask for Gail at. */
function ownNumber(before: string, after: string): boolean {
  if (/^[),\s]*(?:and\s+)?ask\s+for\b/i.test(after)) return false;
  if (MY_OWN.test(before)) return true;
  const m = /^([^]*)(?<!\p{L})(?:my|me)(?!\p{L})([^]*)$/iu.exec(before);
  // "Paul Reyes gave me this number,", "Paul Reyes does my inspections,": it is Paul's.
  if (m && /(?<!\p{L})\p{Lu}[\p{L}'’-]+\s+(?:does|gave|sent|texted|told|called)\s+$/u.test(m[1])) return false;
  // "My cell, for Mark, is".
  const between = m?.[2].replace(/,\s*for\s+\p{Lu}[\p{L}'’-]+\s*,/gu, " ") ?? "";
  return !!m && !/\p{Lu}[\p{L}'’-]*,?\s+(?:is|was)\s+$/u.test(m[1].replace(/^\W*(?:This|That|Here|It)\s/, "")) && !PARTY.test(between) && !SOMEBODY.test(between) && ![...between.matchAll(/(?<![\p{L}\d])\p{Lu}[\p{L}-]*/gu)].some((w) => !/^(?:I|It|WhatsApp|[AP]M)$/.test(w[0]) && !THING.test(w[0]));
}

/** Words that begin a sentence with a capital and name nobody: "Call Teri Vance", "Inspector is Ray Holcomb". */
const OPENS = /^(?:we|you|he|she|they|it|this|that|these|here|there|her|his|their|the|an?|yes|yeah|yep|no|ok|okay|sure|good|great|perfect|thanks|thank|please|so|also|and|but|then|for|if|when|call|phone|text|email|ask|try|use|contact|reach|talk|speak|write|save|add|get|got|have|found|meet|hire|hired|loan|new|lender|inspector|agent|broker|photographer|contractor|roofer|plumber|electrician|stager|appraiser|attorney|lawyer|realtor|banker|escrow|title|listing|seller|buyer|husband|wife|brother|sister)$/i;
/** The number could be somebody else's: "took over from", "he works with". Not "I'm working with". */
const ANOTHER = /\b(?:from|replac\w+|(?:took|takes?|taking|taken)\s+over|(?:fill(?:s|ed|ing)?|stand(?:s|ing)?|stepp?(?:s|ed|ing)?)\s+in|instead\s+of|assistant\s+(?:of|to)|(?:wife|husband|spouse|partner|assistant|boss|son|daughter|brother|sister|mother|father|friend|neighbou?r|colleague)\s+(?:of|for)|(?:works|worked|is\s+working|['’]s\s+working|covers|covering)\s+(?:with|for|alongside)|(?:he|she|they)(?!\s+(?:is|are)\s*$|['’](?:s|re)\s*$))\b/i;
/** Words behind a number that give it to somebody else: "is Omar's number", ", ask for Omar", " (Omar's cell)". */
const NOT_THEIRS = /^\)?\s+(?:is|was)\b|^.*?(?:(?<!\p{L})(?!(?:That|It|She|He|Here|There)['’])\p{Lu}[\p{L}-]*['’]s?(?!\p{L})(?=\s*(?:[).,;!?]|$)|(?:\s+\p{Ll}+)?\s+(?:cell|number|phone|mobile|line|office|desk)\b)|\bask\s+for\b)/u;
/** Words behind a number that take it back: "the old number", "no longer works", "Wrong number, sorry", "Sorry, that is Ken's number". */
const NOT_ANY_MORE = /\b(?:old|wrong|former|previous|no\s+longer|any\s?more|used\s+to|disconnected|dead|out\s+of\s+service|sorry|mistake|typo|mixed\s+up|scratch\s+that|never\s?mind|instead|actually|ends?\s+in|ending\s+in|belongs?\s+to|(?:new|other|different|right|correct)\s+(?:cell|number|phone|one)|changed|(?:not|\p{L}+n['’]t)\s+(?:his|her|their|the\s+right|use|call|text|work|working|good|valid|in\s+use|right))\b/iu;
/** The same, said of the number itself: "that's not it", "ignore that number", "It is out of date", "I mean 0191", "That is his wife's", "(office)". */
const TAKEN_BACK = new RegExp(
  `(?<!\\p{L})(?:not|(?:isn|wasn)['’]?t)\\s+(?:it|the\\s+(?:one|number)|that\\s+(?:one|number))(?=\\s*(?:[.,;!]|$))|(?<!\\p{L})(?:ignore|delete|strike|forget|disregard|scrap|remove|cross\\s+out|skip|erase)\\s+(?:that|it|this|the\\s+number)(?!\\p{L})` +
    `|(?<!\\p{L})(?:out\\s*(?:dated|[\\s-]of[\\s-]date)|not\\s+in\\s+service|(?:number|line|phone|cell|one)\\s+is\\s+(?:down|off|gone)|(?:switched|swapped|lost)\\s+(?:his|her|their|the)?\\s*(?:numbers?|phones?|cells?|lines?)|got\\s+(?:himself\\s+|herself\\s+)?a\\s+new\\s+one|has\\s+a\\s+new\\s+one|correction|double[\\s-]?check\\s+(?:that|it|this|the\\s+number)|(?:verify|confirm)\\s+(?:it|that)|not\\s+sure\\s+(?:that|it|if)|(?:not|\\p{L}+n['’]?t)\\s+(?:write|save|share|give|dial|try)|(?:has|have)\\s+(?:that|the)\\s+one|the\\s+one\\s+(?:for|of)|gave\\s+it\\s+up|it\\s+(?:goes|rings)|that\\s+was\\s+before|ask\\s+(?:for|his|her)|let\\s+me\\s+(?:look|check)\\s+(?:again|that|it)|(?:oops|whoops)|left\\s+(?:that|his|her)\\s+(?:company|firm|job|office))(?!\\p{L})` +
    // The number spoken of once more: "Check that number", "The last four are 0191". Not "his cell", "call his direct line".
    `|(?<!\\p{L})(?<!(?:his|her|their)\\s+(?:(?:direct|own|work|personal|mobile|cell|best|main)\\s+)*)(?:numbers?|cell|phone(?!\\s+(?:him|her|them|me|you)(?!\\p{L}))|digits?|last\\s+(?:two|three|four)|landline|fax)(?!\\p{L})|(?<![\\d,.$/-])0\\d{3}(?![\\d-])` +
    // Other last digits: "I mean 0191", "It should be 0191", "Make that 0191", "0191, I mean".
    `|(?<!\\p{L})(?:I\\s+mean(?:t)?|make\\s+(?:that|it)|should\\s+(?:be|read|say)|(?:it['’]?s|it\\s+is|rather|no,?)(?=\\s+\\d+\\s*(?:[.,;!)]|$))|ends?\\s+with)\\s+\\d{2,4}(?![\\d,.:]*\\d|\\s*(?:[ap]\\.?m|k|percent|%|days?|years?|minutes?|miles?|feet|thousand)(?!\\p{L}))|\\d{2,4},?\\s+I\\s+mean` +
    // Whose it is instead, without a name: "That is his wife's", "It's my number", "That's the front desk", ", his wife's cell".
    `|(?:his|her|their|my|our|the)\\s+\\p{Ll}+['’]s\\s+(?:\\p{Ll}+\\s+)?(?:cell|number|phone|mobile|line)(?!\\p{L})|(?<!\\p{L})(?:that|this|it)(?:['’]s|\\s+is|\\s+was)\\s+(?:(?:actually|just|only|really)\\s+)?(?:(?:(?:his|her|their|my|our|the)\\s+)?\\p{L}+['’]s?(?=\\s*(?:[.,;!)]|$))|my\\s+(?:own\\s+)?(?:cell|number|phone|line)|mine(?!\\p{L})|(?:his|her|their|my|our|the|an?)\\s+(?:\\p{L}+\\s+)?(?:wife|husband|partner|brother|sister|son|daughter|assistant|secretary|boss|friend|office|desk|company|shop|front\\s+desk|fax|home)(?=\\s*(?:[.,;!)]|$)))`, "iu");
/** "It's Ken", "That is Ken", "(Ken)": a name with a capital, that is no day and no month. */
const IT_IS_ONE = new RegExp(`(?<!\\p{L})(?:[Tt]hat|[Tt]his|[Ii]t)(?:['’]s|\\s+is|\\s+was)\\s+(?!(?:${DAY}|${MONTH}|I)(?!\\p{L}))\\p{Lu}\\p{Ll}+|^\\s*\\(\\s*\\p{Lu}\\p{Ll}+\\s*\\)`, "u");
/** "My cell is 206-555-0111", "Phone: 206-555-0111". */
const ANOTHER_WHOLE = new RegExp(`(?<!\\p{L})(?:(?:my|me|our)(?!\\p{L})[^.!?\\n]*?|(?:cell|phone|mobile|office|direct|tel|fax)[:.]?\\s*)(?:${PHONE.source})`, "giu");
/** Right behind the number: "(his wife)", "(office)", ", I think", "or something like that". */
const UNSURE = /^[\s,.;)-]*(?:\(\s*(?:(?:his|her|their|the|my|our)\s+)?(?:\p{L}+\s+)?(?:wife|husband|partner|brother|sister|son|daughter|assistant|secretary|boss|friend|office|desk|company|shop|fax|home|I\s+think|maybe|not\s+sure)(?!\p{L})|(?:I\s+(?:think|guess|believe)|not\s+sure|maybe|probably|if\s+I\s+remember|or(?=\s+(?:something|so|\d))|his\s+(?:wife|office)|her\s+(?:husband|office))(?!\p{L}))/iu;
const SOMEBODYS = /(?<!\p{L})(\p{Lu}[\p{L}-]*)['’]s\s+(?:\p{Ll}+\s+)?(?:cell|number|phone|mobile|line)\b/gu;

/** Whether the words in front of a name hold somebody else who could own the number behind it. user is the first name of the User, who may be spoken to: "Hi Joan, call Teri Vance". */
function somebodyElse(ahead: string, user: string | undefined): boolean {
  const text = ahead.replace(/^\W*(?:(?:hi|hey|hello|dear|thanks|thank you)\s+)?(\p{Lu}[\p{L}'’-]*)\s*,/iu, (all, name: string) => (name === user ? "" : all)).trim();
  // "The new lender for Gail Moreno", "sits beside Gail Moreno", and not "ask for" or "the number for".
  return ANOTHER.test(text) || /\p{L}\s+(?:of|for|after|beside|behind|under|near|opposite|across\s+from|(?:next|married|related|reports?)\s+to)$/iu.test(text) && !/\b(?:ask(?:ing)?|looking|number|cell|phone|mobile|line|extension|contact|info|details|card)\s+(?:of|for)$/i.test(text) || [...text.matchAll(/(?<![\p{L}\d])\p{Lu}[\p{L}-]*/gu)].some((m) => !/^(?:I|Dr|Mrs?|Ms)$/.test(m[0]) && (/[\p{L}\d]/u.test(text.slice(0, m.index)) || !OPENS.test(m[0])));
}

/**
 * The phone numbers in the lines that notes about people cite and that stand in no note, all being every note there is.
 * By the place of the note in people: the sentence to put behind it, "Phone 206-555-0172.", where the number stands directly
 * behind that person's name, "Teri Vance at Cascade Credit Union, 206-555-0172", nobody else is named before, and nothing behind it takes it back. Else null: somebody has to look whose it is.
 * What the User says of their own number is left out. A question that holds the number is no note that holds it.
 */
export function numbersLeftOut(people: { subject: string | null; statement: string; lineIdx: number[] }[], lines: { speaker: string; text: string }[], all: string[], user: string | null | undefined): Map<number, string | null> {
  const out = new Map<number, string | null>();
  const known = new Set(all.flatMap((s) => (s.match(PHONE) ?? []).map(digits)));
  const nameOf = (i: number) => /^(?!(?:The|Mr|Mrs|Ms|Miss|Dr)\b)\p{Lu}[\p{L}-]+(?!['’\p{L}])/u.exec(people[i].subject?.trim() ?? "")?.[0] ?? null;
  const first = user?.trim().split(/\s+/)[0];
  for (const [n, line] of lines.entries()) {
    const cites = people.flatMap((p, i) => (p.lineIdx.includes(n) ? [i] : []));
    if (!cites.length) continue;
    const isNamed = (i: number) => !!nameOf(i) && new RegExp(`(?<!\\p{L})${esc(nameOf(i)!)}(?!\\p{L})`, "u").test(line.text);
    const about = cites.some(isNamed) ? cites.filter(isNamed) : cites;
    for (const sentence of line.text.split(/(?<=[.!?])(?<!\b(?:Dr|Mrs?|Ms)\.)(?!(?<=\bNo\.)\s+\d)\s+/)) {
      const found = phonesIn(sentence);
      for (const { number, at } of found) {
        // The rest of that line and the two behind it.
        const behind = [line.text.slice(line.text.indexOf(number) + number.length), ...lines.slice(n + 1, n + 3).map((l) => l.text)].join("\n");
        // "That's Paul's cell" is his own, "(cell)" says what it is, and "my cell is 206-555-0111" tells another number.
        const his = cites.reduce((text, i) => (nameOf(i) ? text.replace(new RegExp(`(?<!\\p{L})${esc(nameOf(i)!)}['’]s(?!\\p{L})`, "gu"), "his") : text), behind.replace(/^\s*\(?(?:cell|mobile|phone|direct)(?!\p{L})\)?/iu, "").replace(ANOTHER_WHOLE, " "));
        const taken = NOT_ANY_MORE.test(behind) || TAKEN_BACK.test(his) || IT_IS_ONE.test(his) || UNSURE.test(behind) || [...behind.matchAll(SOMEBODYS)].some((m) => !/^(?:That|It|He|She|Here|There|What|Who)$/.test(m[1]) && !cites.some((i) => nameOf(i) === m[1]));
        const before = sentence.slice(0, at);
        if (known.has(digits(number)) || ([first, "Me"].includes(line.speaker.trim().split(/\s+/)[0]) && (ownNumber(before, sentence.slice(at + number.length)) || new RegExp(`(?<!\\p{L})${esc(first ?? "")}(?:\\s+\\p{Lu}[\\p{L}'’-]+)?[,:]?\\s*\\(?$`, "u").test(before)))) continue;
        const name = about.length === 1 ? nameOf(about[0]) : null;
        const direct = name &&
          new RegExp(`(?<!\\p{L})${esc(name)}(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,2}(?:['’]s\\s+(?:new\\s+)?(?:cell|number|phone|mobile)(?:\\s+number)?\\s+is)?(?:\\s+at\\s+(?:the\\s+)?\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+){0,3})?[,:]?\\s*\\(?$`, "u").exec(before);
        const theirs = direct && !taken && !somebodyElse(before.slice(0, direct.index), first) && !NOT_THEIRS.test(sentence.slice(at + number.length)) && found.length === 1 && !people[about[0]].statement.match(PHONE) && !/\b(?:not|and|or|instead|old|my|me|our|was)\b/i.test(before);
        for (const i of about) if (out.get(i) !== null) out.set(i, theirs && !out.has(i) ? `Phone ${number}.` : null);
      }
    }
  }
  return out;
}

const CONDITION = "(?:if|unless|as\\s+long\\s+as|provided|only\\s+(?:when|once))";
const PARTY = /\b(?:lender|bank|credit\s+union|seller|buyer|owner|landlord|tenant|insurer|insurance|HOA|association|appraiser|inspector|contractor|builder|agent|broker|attorney|lawyer|escrow|company|parents?|famil(?:y|ies))(?=s?\b)/i;
/** Words with a capital in front of a condition that name nobody. */
const THING = new RegExp(`^(?:${DAY}|${MONTH}|offer|approval|price|deal|closing|sale|purchase|contract|inspection|showing|which|who)$`, "i");
/** Words that begin an answer and bring up nobody. */
const NOBODY = /^(?:I|we|you|they|it|this|yes|yeah|yep|yup|no|nope|not|ok|okay|sure|good|great|nice|perfect|fine|right|same|thanks|thank|please|so|and|but|or|any|did|do|does|have|has|is|are|will|would|can|could|should|what|when|why|how|let|just|only|still|yet|maybe|probably|now|today|yesterday|tonight|oh|ah|well|hm+|really|got|hi|hey|hello)$/i;
/** Other people, however they are called: "the title people", "the Hendersons", "I spoke with ken". */
const SOME_PEOPLE = /(?<!\p{L})(?:spoke|talked|met|asked|heard|called)\s+(?:(?:with|to|from)\s+)?(?!(?:you|them|they|it|back|about|again|me|us|yesterday|today|this|if|when|whether|for|and)(?!\p{L}))\p{L}|(?<!\p{L})(?:people|folks|guys?|neighbou?rs?|everybody|everyone|somebody|someone|others?|couple|title|team|crew|office|parents?|famil(?:y|ies)|(?:hus|house)bands?|wi(?:fe|ves)|brothers?|sisters?|sons?|daughters?|kids|children|friends?|cousins?|aunts?|uncles?|twins|surveyors?|painters?|plumbers?|roofers?|electricians?|movers?|cleaners?|stagers?|photographers?|partners?|manager|managers|board|county|city|court|judge|clerk)(?!\p{L})|(?<!\p{L})(?:the|my|our|his|her|their|those|these|some|both|two|three|other)\s+(?:\p{L}+\s+)?(?!(?:was|is|has|does|this|news|yes|always|address|terms|papers|disclosures|photos|pictures|keys|taxes|fees|repairs|dishes)(?!\p{L}))\p{L}+s(?!\p{L})/iu;
/** The words of a condition that tell it from another one, by their stems. */
const weigh = (text: string) => [...new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !/^(?:this|that|then|they|them|with|have|will|been|from|only|gets?|getting|needs?|wants?|before|after|when|once|does|also|very|just|today|tomorrow|day|days|week|weeks|month|months|year|(?:mon|tues|wednes|thurs|fri|satur|sun)day)$/.test(w)).map((w) => w.replace(/(?:ing|ed|es|s|e)$/, "")))];

/**
 * True for a text that says who sets a condition where the talk only says "they": "They'll take it if we get the inspection
 * done this week" is no word of the lender, whichever line names one. own holds the names of the User and the client, who
 * are not meant. A text about another condition, one that names nobody, and one whose party can be meant by "they" pass:
 * it stands in that very line, at the end of one of the two before or in a question before, said something earlier, or has that condition in a line of its own.
 */
export function onlyThey(lines: string[], own: string): (text: string) => boolean {
  const lower = lines.map((line) => line.toLowerCase());
  const stems = lines.map(weigh);
  const shared = (a: string[], b: string[]) => a.filter((w) => b.includes(w)).length > 1;
  const said = lines.flatMap((line, n) =>
    [...line.matchAll(new RegExp(`\\bthey(?:['’](?:ll|d|re|ve))?\\s[^.!?]*?\\b${CONDITION}\\s+([^.!?]+)`, "gi"))].map((m) => ({ n, on: weigh(m[1]) })).filter((x) => x.on.length > 1));
  const mine = new Set(own.split(/[^\p{L}-]+/u).filter(Boolean));
  /** Whether a text names a person or a company other than who, the User and the client, or speaks of other people. A name counts wherever it stands. */
  const somebody = (part: string, who: string) => SOME_PEOPLE.test(part) ||
    [...part.matchAll(/(?<![\p{L}\d'’])\p{Lu}[\p{L}-]*/gu)].some((m) => !mine.has(m[0]) && !who.includes(m[0].toLowerCase()) && !THING.test(m[0]) && !/^(?:I|OK)$/.test(m[0]) && (!NOBODY.test(m[0]) || /[\p{L}\d,][^\S\n]+$/u.test(part.slice(0, m.index))));
  /** Every sentence is an answer or speaks of I, we, you, it or they. One that begins with anything else may bring up somebody. */
  const nobodyNew = (part: string, who: string) => !somebody(part, who) && part.split(/[.!?\n]+/).every((x) => {
    const word = /[\p{L}-]+/u.exec(x)?.[0];
    return !word || NOBODY.test(word) || THING.test(word) || mine.has(word);
  });
  return (text) => {
    if (!said.length) return false;
    const clause = new RegExp(`\\b(?:${CONDITION}|needs?|wants?|requires?|insists?\\s+on|depends?\\s+on)\\b([^.!?;]*)`, "i").exec(text);
    if (!clause) return false;
    // "If the inspection is done, the lender will": who it is stands behind the comma.
    const comma = clause[1].search(/,(?!\d)/);
    const rest = text.slice(0, clause.index) + (!clause.index && comma >= 0 ? clause[1].slice(comma) : "");
    const about = weigh(!clause.index && comma >= 0 ? clause[1].slice(0, comma) : clause[1]);
    // Who does it is named first in the last part that names anybody: "Tom's lender, which will proceed".
    const named = rest.split(/,(?!\d)|;|\b(?:that|but|while|because|so)\b/).map((part) => [...part.matchAll(new RegExp(`(?<![\\p{L}\\d])\\p{Lu}\\p{Ll}[\\p{L}-]+(?!['’\\p{L}])|${PARTY.source}`, "gu"))].map((m) => m[0]).find((w) => PARTY.test(w) || (/^\p{Lu}/u.test(w) && !OPENS.test(w) && !THING.test(w)))).filter((w) => w !== undefined).at(-1);
    if (!named || mine.has(named) || mine.has(named.replace(/e?s$/, ""))) return false;
    const who = named.toLowerCase();
    const spoke = new RegExp(`${esc(who)}[^.!?]{0,30}\\b(?:calls?|called|say|says|said|came\\s+back|got\\s+back|wrote|writes|texted|emailed|told|answered|replied|responded|countered|agreed|offered)\\b|\\b(?:hear|heard|word|news)\\s+(?:back\\s+)?from\\s[^.!?]{0,30}${esc(who)}|\\b(?:talk|talked|spoke|speak)\\s+(?:to|with)\\s[^.!?]{0,30}${esc(who)}`);
    const ends = (line: string | undefined) => !!line && line.trim().split(/(?<=[.!?])\s+/).at(-1)!.includes(who);
    // "Did the seller see our offer?" up to four lines before, and no other party since: "they" is the seller.
    const others = (part: string) => [...part.matchAll(new RegExp(PARTY.source, "gi"))].some((m) => !who.includes(m[0].toLowerCase()) && !m[0].toLowerCase().includes(who));
    const asked = (n: number) => [1, 2, 3, 4].some((back) => {
      const at = (lower[n - back] ?? "").split(/(?<=[.!?])\s+/);
      const q = at.findLastIndex((sentence) => sentence.endsWith("?") && sentence.includes(who));
      // Anybody else since, by name or as "the title people", may be the ones who sign as well: then nobody can say who they are.
      const raw = (lines[n - back] ?? "").split(/(?<=[.!?])\s+/);
      const since = [raw.slice(q + 1).join(" "), ...lines.slice(n - back + 1, n), lines[n].split(/\bthey\b/i)[0]].join("\n");
      if (q >= 0 && (somebody(raw[q], who) || !nobodyNew(since, who))) return false;
      return q >= 0 && !others([at.slice(q).join(" "), ...lower.slice(n - back + 1, n), lower[n].split(/\bthey\b/)[0]].join("\n"));
    });
    return said.some(({ n, on }) => shared(on, about) && !asked(n) && !lower[n].includes(who) && !ends(lower[n - 1]) && !ends(lower[n - 2]) && !lower.slice(0, n).some((line) => spoke.test(line)) && !lower.some((line, i) => line.includes(who) && shared(on, stems[i])));
  };
}

/** A summary without the last clause of a sentence, or the sentence, that doubt is true for. It never ends up empty, and no "They also want" loses the sentence that says who. */
export function withoutClause(summary: string, doubt: (text: string) => boolean): string {
  const kept = summary.split(/(?<=[.!?])(?<!\b(?:Dr|Mrs?|Ms|St|Ct|Ave|Rd|Ln|Dr|Pl|Blvd)\.)\s+/).flatMap((sentence, i, all) => {
    if (/^(?:They|It|This|That|These|Those|He|She|Both|Their|Its|His|Her)\b/.test(all[i + 1] ?? "")) return [sentence];
    const cut = /^([\s\S]+),\s+(?:and|but|while)\s+([\s\S]+)$/u.exec(sentence);
    if (cut) return doubt(cut[2]) && !doubt(cut[1]) ? [`${cut[1]}.`] : [sentence];
    return doubt(sentence) && !sentence.includes(";") ? [] : [sentence];
  });
  return kept.length ? kept.join(" ") : summary;
}

const STREET = "(?:St|Street|Ave|Avenue|Pl|Place|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Way|Blvd|Boulevard|Ter|Terrace|Cir|Circle|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Row)";
const ADDRESS = new RegExp(`(?<!\\p{L})(\\d{1,5}\\s+(?:[NSEW]\\.?\\s+)?((?:\\p{Lu}[\\p{L}'’]+|\\d+(?:st|nd|rd|th))(?:\\s+\\p{Lu}[\\p{L}'’]+)?))\\s+${STREET}(?![\\p{L}\\d])(?!\\s+${STREET}(?![\\p{L}\\d]))(\\.(?=\\s*(?:[,;:)]|\\p{Ll}|\\d)))?`, "gu");

/**
 * Takes the kind of a street off an address that was only said without one: "14 Maple" is not "14 Maple St", and it could be
 * a lane. Chinese has no space beside it: "看14 Maple那套". Any kind said for that name counts, and an address that was never said without its kind is left as it is.
 */
export const withoutGuessedStreets = (given: string) => (text: string) =>
  text.replace(ADDRESS, (all, address: string, name: string) =>
    new RegExp(`(?<![\\p{Script=Latin}\\d])${esc(name)}\\s*(?:(?<=\\s)${STREET}(?!\\p{Script=Latin})|(?:大|车|林荫)?[街路道巷弄]|胡同)`, "iu").test(given) || !new RegExp(`(?<![\\p{Script=Latin}\\d])${esc(address)}(?![\\p{Script=Latin}\\d])`, "iu").test(given) ? all : address);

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
  const message = /\b(?:e-?mail|text|SMS|message|letter|note|reply)\b/i.test(`${asked.title} ${asked.instructions ?? ""}`) || /\b(?:e-?mail|text|SMS|message)\b/i.test(asked.description) || /^[ \t]*(?:Subject:|(?:Hi|Hello|Dear|Good (?:morning|afternoon|evening))\b|\p{Lu}[\p{L}'’-]+(?: and \p{Lu}[\p{L}'’-]+)?,(?:[ \t]*$|[ \t]+(?:here|this|these|I|we|you|your|as|thank)\b))/mu.test(text);
  return !message && /^(?:Research|Listing shortlist|Comparison table)$/.test(category) ? text.replace(new RegExp(`(?<!:[ \\t]*)\\n\\s*(?:Prepared by:?\\s+)?${esc(first)}\\s*$`), "").trimEnd() : text;
}

/** "[CONFIRM PREAPPROVAL LETTER]" becomes "[ADD: CONFIRM PREAPPROVAL LETTER]", and so does "[Repeat the four lines above ...]". Only that form is marked in the draft and holds back its delivery. */
export const asNotes = (body: string) => body.replace(/\[(?:CONFIRM|CHECK|VERIFY|INSERT|TBD|OPEN):\s*(?=[^\][]{3,280}\](?!\())/gi, "[ADD: ").replace(/\[(?=(?:CONFIRM|CHECK|VERIFY|INSERT|FILL IN|TBD|REPEAT|Confirm|Check|Verify|Insert|Fill in|Repeat)\b(?!-))([^\][]{3,280})\](?!\()/g, "[ADD: $1]");

/**
 * "Prepare a call sheet for the Friday call with Gwen" without its weekday: the day is stored and shown beside the title.
 * "The Friday and Saturday showings" and "the Monday after Christmas" are no such thing.
 */
export const withoutWeekday = (title: string) =>
  title
    .replace(new RegExp(`\\bthe (?:${DAY}) (?!(?:and|or|to|through|before|after|at|in|on|of|when|that|is|was|hours)\\b)(?=[a-z])`, "g"), "the ")
    .replace(new RegExp(`(?<=\\s)(?<!\\b(?:Good|Black|Easter|Cyber|and|or) )(?:(?:the|this|next|last) )?(?:${DAY})['’]s (?!(?:and|or)\\b)(?=[a-z])`, "g"), "the ");

/** A message ends with her name. The company the model puts below it goes. */
export const endsWithHer = (body: string, name: string | null | undefined, company: string | null | undefined) => {
  const lines = body.trimEnd().split("\n");
  const above = lines.at(-2)?.trim();
  return company?.trim() && name && above && (above === name.trim() || above === name.trim().split(/\s+/)[0]) && lines.at(-1)!.trim() === company.trim() ? lines.slice(0, -1).join("\n") : body;
};

/** "Photos of 418 Juniper Lane on Tuesday at 2 PM at 418 Juniper Lane" names the house once in the sentence. Another unit or street at the end is another place. */
export const onePlace = (text: string) => text.replace(/\b(\d+\s+(?:\p{Lu}[\p{L}.]*\s+){1,3}\p{Lu}\p{L}*)\b([^.?!\n[\]]*?),?\s+at\s+\1\b(?!,?\s+(?:#|\d|\p{Lu}))/gu, "$1$2");

/** "At Renata's lowest acceptable price, the floor price on file, so she can compare" without the words between the commas: they say the price again and send the VA to look for it. */
export const withoutOnFile = (text: string) => text.replace(/\b(\p{Ll}+),\s+the\s+(?:\p{Ll}+\s+){0,2}\1\s+on\s+file(?=[,.;]|$)(?!,?\s+(?:and|or)\b)/gu, "$1");

/** "Build a shortlist in Fairmont, up to $560,000" without the amount, which can change while the work is open. Only when the text below names it too, and never the half of a range or of a sentence. */
export const withoutAmount = (title: string, description: string) =>
  title.replace(/,?\s+(?:priced\s+)?(?:at\s+)?(?:under|below|over|above|at|around|about|near|up\s+to|at\s+or\s+under)\s+(\$\d[\d,]*(?:\.\d+)?(?:\s?[kKmM]\b)?)(?=\s+(?:for|in|near|with)\b|\s*$)/g, (all, amount: string, at: number) => (description.includes(amount) && !/\b(?:and|or|but|than|is|are|was|were|be|now|of|for|from\s+\$\S+|between\s+\$\S+)$|\b(?:that|not|never|keep|whether|if)\b/i.test(title.slice(0, at)) ? "" : all));

/** The same sentence under two sections stands once, where its promise and its work are. */
export const onceEach = <T extends { section: string; statement: string; suggested_task: unknown }>(facts: T[]) =>
  facts.filter((f) => f.section === "next_steps" || f.suggested_task || !facts.some((g) => g.section === "next_steps" && g.statement === f.statement));

const PUBLIC = "(?:the\\s+)?(?:county|city|town|state|school|district|assessor|recorder|(?:permit|tax|planning|building|zoning)\\s+(?:office|department|board))\\b";
/** What is read and not asked: "Confirm with the preapproval letter that the limit is $420,000". */
const PAPER = "(?:(?!\\b(?:that|whether|for|about|to)\\b)[^.,;:()])*\\b(?:letter|records?|listing(?!\\s+(?:agent|office|broker))|MLS|contract|documents?|disclosures?|reports?|statement|website|site|page|survey|deed|lease|photos?|copy|notes?)\\b";
/** Who is outside and named: the lender, "Walter Brandt". */
const WHO = "the\\s+(?:lender|clients?|buyers?|sellers?|photographer|inspector|listing\\s+agent)|\\p{Lu}[\\p{L}-]+(?:\\s+\\p{Lu}[\\p{L}-]+)?";
const OFFICE = "(?:(?:title|escrow|mortgage|insurance|management|closing)\\s+(?:company|office|officer|agent|attorney|contact)|loan\\s+officer|credit\\s+union|property\\s+manager|lender|bank|attorney|lawyer|contractor|appraiser|insurer|HOA)";
/** One or two of them: "Dale and Connie", "the title company or closing contact". */
const WHOM = `(?:(?:the|her|his|their)\\s+${OFFICE}|${WHO})(?:\\s+(?:and|or)\\s+(?:(?:(?:the|her|his|their)\\s+)?${OFFICE}|${WHO}))?`;

/** "The closing date of Friday, January 29 is not confirmed." Null when it is more than one thing, or not certain whether it is one or many. */
function notConfirmed(thing: string): string | null {
  if (/\b(?:and|or|that|which|who|whether|if|before|after|against)\b/i.test(thing) || new RegExp(`,\\s+(?!(?:${MONTH})\\s+\\d|\\d{4}\\b)`).test(thing)) return null;
  const head = thing.split(/\s+(?:of|for|on|at|in|to|from|about|near|by|under|over|between|as)\b/)[0].split(/\s+/).at(-1) as string;
  if (!/^\p{L}{3,}$/u.test(head) || /^(?:people|children|feet|men|women|gas)$/i.test(head)) return null;
  return `${thing[0].toUpperCase()}${thing.slice(1)} ${/[^su]s$/.test(head) && !/is$/.test(head) ? "are" : "is"} not confirmed`;
}

/**
 * What is missing, without telling the assistant to reach somebody outside. "Confirm with Walter Brandt that the shed
 * stays" becomes "Whether the shed stays", and "(look it up or ask the listing office for it)" loses its last part.
 * "Confirm with Simone the showing" loses the name when people, the client and the notes about people, holds it, and
 * "Confirm the payoff with a current statement from the lender" says "The payoff is not confirmed." The User herself
 * and a public office may be asked.
 */
export function onlyMissing(gap: string, name: string | null | undefined, people = ""): string {
  const first = name?.trim().split(/\s+/)[0];
  const not = `(?!${PUBLIC}|${PAPER}${first ? `|${esc(first)}(?!\\p{L})` : ""})`;
  const known = (who: string) => who.split(/\s+(?:and|or)\s+/).every((one) => /^\p{Ll}|^HOA$/u.test(one) || one.split(/\s+/).every((w) => w !== first && new RegExp(`(?<!\\p{L})${esc(w)}(?!\\p{L})`, "u").test(people)));
  return gap
    // The list is no form to fill: "Doug's email address: [ADD: Doug's email address]". Only here: in a draft its last line is a gap.
    .replace(/\s*:\s*\[ADD\b[^\]]*\](?=[.\s]*$)/, "")
    .replace(new RegExp(`(?<=^|[.]\\s+)(?:Confirm|Check|Verify)\\s+((?:the|her|his|their)\\s+(?:(?!\\b(?:is|are|was|were|be|has|have|had|can|will|listed|with)\\b)[^;.()])+?)\\s+with\\s+(?:an?\\s+(?:[\\p{L}-]+\\s+){0,3}?(?:statement|letter|quote|document|confirmation|figure)\\s+from\\s+)?(${WHOM})(?:\\s+\\((?:currently\\s+)?(?:unverified|not\\s+(?:yet\\s+)?verified)\\))?(?=[.;]|$)`, "gu"), (all, thing: string, who: string) => (known(who) && notConfirmed(thing)) || all)
    // "Confirm that the home is listed with Doug Renfro" says something else, so no verb may stand in between.
    .replace(new RegExp(`(?<=^|[.]\\s+)((?:Confirm|Check|Verify)\\s+(?:the|each|her|his|their)\\s+(?:(?!\\b(?:is|are|was|were|be|has|have|had|can|will|listed|with)\\b)[^;.()])+?)\\s+with\\s+(${WHO}(?:\\s+and\\s+(?:${WHO}))?)(?=\\s*(?:\\(|[.,;]|$)|\\s+before\\b)`, "gu"), (all, thing: string, who: string) => (known(who) ? thing : all))
    .replace(new RegExp(`(?<=^|[.,]\\s+|\\b(?:and|then)\\s+)([Cc]onfirm|[Cc]heck|[Vv]erify)\\s+with\\s+(${WHO}(?:\\s+and\\s+(?:${WHO}))?)(?:(?=\\s+(?:the|each|her|his|their|an?|what|which|when|where|how)\\s)|(?<!^[^,]*)(?=\\s+(?:that|whether)\\s)|:(?=\\s+(?!(?:is|are|was|were|do|does|did|has|have|can|could|will|would)\\b)[\\p{Ll}\\d$][^?:]*$))`, "gu"), (all, verb: string, who: string) => (known(who) ? verb : all))
    .replace(new RegExp(`(?<=^|[.]\\s+)Ask\\s+(${WHO}(?:\\s+and\\s+(?:${WHO}))?)\\s+for\\s+the\\s+((?:(?!\\b(?:and|or|that|which|so|before|after|by|if|when|until|to)\\b)[^;.,:()?])+)(?=[.;]|$)`, "gu"), (all, who: string, thing: string) => (known(who) ? `The ${thing}` : all))
    // "Confirm the payoff with the lender or a current statement" keeps the statement.
    .replace(/^((?:Confirm|Check|Verify)\s[^;.]+?\swith)\s+the\s+(?:lender|clients?|buyers?|sellers?|photographer|inspector|listing\s+agent)\s+or\s+(?=(?:an?|the|public|county)\s)/, "$1 ")
    .replace(new RegExp(`^(?:Confirm|Check|Verify)\\s+with\\s+${not}[^.,;:()]{2,60}?\\s+(?:that|whether)\\s+(?=\\S)`, "u"), "Whether ")
    .replace(new RegExp(`(\\((?:look|find|check|see|search)\\b[^()]*?),?\\s+or\\s+(?:ask|call|email|text|contact)\\s+${not}[^(),;.]*(?=\\))`, "iu"), "$1");
}

/* ---------- What nobody said ---------- */

const COUNT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBER = `(?:\\d{1,2}(?:\\.\\d)?|${COUNT.slice(1).join("|")})`;
const numberOf = (word: string) => (COUNT.includes(word.toLowerCase()) ? COUNT.indexOf(word.toLowerCase()) : Number(word));
/** "three" and "3" are the same number. */
const bothWays = (n: string) => (COUNT[numberOf(n)] ? `(?:${numberOf(n)}|${COUNT[numberOf(n)]})` : esc(n));

/** Bedrooms and baths the way people text them: "4 BRs", "4bdrm", "2 bths". */
const BED = "(?:bed|bdr?s?\\b|bdrms?\\b|bdroom|brm?s?\\b)";
const BATH = "(?:bath|bth|bas?\\b)";
const HALF = "(?:(?:half|1/2)[\\s-]+(?:bath|bth|ba\\b)|powder\\s+room)";

/** What was said, with its figures the way the model writes them: "two and a half baths" is 2.5, "3/2.5" and "4b/2b" are beds and baths, "both cars" are two. */
const inFigures = (given: string) =>
  given
    .replace(new RegExp(`(?<![\\p{L}\\d./])(\\d{1,2}|${COUNT.slice(1).join("|")})(?:[\\s-]+and[\\s-]+(?:a|one)[\\s-]+half\\b|[\\s-]+1/2(?!\\d)|\\s?½)`, "giu"), (_, n: string) => `${numberOf(n)}.5`)
    .replace(new RegExp(`\\b(${NUMBER})\\s+((?:full\\s+)?(?:bath(?:room)?s?\\s+)?)(?:and|plus|,)\\s*(?:a|one|1)\\s+half(?=[\\s-]+bath|[\\s.,;]|$)`, "gi"), (all, n: string) => `${all} (${numberOf(n)}.5 bath)`)
    // "A bath and a half", "one full bath and a powder room", "a half bath and two full baths".
    .replace(/\ba\s+(?:full\s+)?bath(?:room)?\s+and\s+a\s+half\b(?![\s-]+bath)/gi, "$& (1.5 bath)")
    // "3 beds, bath and a half in Fairmont", and not "the bath and a half acre".
    .replace(/(?<=(?:^|[,;:.!?+\n]|\b(?:and|with|plus|need|want|beds?|bedrooms?|brs?|bds?)\b)\s*)bath\s+and\s+a\s+half\b(?=\s*(?:[.,;:!?)\n]|$)|\s+(?:in|at|on|near|for|with|please|minimum|min)\b)/gi, "$& (1.5 bath)")
    .replace(new RegExp(`\\b(${NUMBER}|an?)[\\s-]+(?:full\\b|(?:full\\s+)?${BATH})[^.\\n]{0,40}?\\b${HALF}`, "gi"), (all, n: string) => `${all} (${/^an?$/i.test(n) ? 1 : numberOf(n)}.5 bath)`)
    .replace(new RegExp(`\\b${HALF}[^.\\n]{0,20}?\\b(${NUMBER}|an?)[\\s-]+(?:full\\b|(?:full\\s+)?${BATH})`, "gi"), (all, n: string) => `${all} (${/^an?$/i.test(n) ? 1 : numberOf(n)}.5 bath)`)
    .replace(/\b(?:an?|one|1)\s+half[\s-]+bath/gi, "(0.5 bath) $&")
    // "4br2ba", "4bd2.5ba": no space ends the word for the beds.
    .replace(/(?<![\d/.$])(\d{1,2})\s?(?:brm?s?|bdr?m?s?|beds?)(\d(?:\.\d)?)\s?(?:ba(?:s|ths?)?|bths?)\b/gi, "$1 bed $2 bath")
    .replace(/(?<![\d/.$])([1-9])\s?(?:b\s?[/,]?|[/x×])\s?([1-9](?:\.\d)?)(?:\s?\/\s?([1-9]))?(?:\s?b\b|(?![\d/]))/gi, (_, beds: string, baths: string, cars?: string) => `${beds} bed ${baths} bath${cars ? ` ${cars} car` : ""}`)
    .replace(new RegExp(`\\b(${NUMBER}|an?)\\s+((?:${BED}|${BATH})[^.\\n]{0,30}?\\b(?:plus|and)\\s+(?:one|another)\\b)`, "gi"), (all, n: string, rest: string) => `${all} (${(/^an?$/i.test(n) ? 1 : numberOf(n)) + 1} ${rest.startsWith("ba") ? "bath" : "bed"})`)
    .replace(/\b(second|third|fourth|fifth|sixth)\s+(?=bed|bath|car\b)/gi, (all, n: string) => `${all}(${["second", "third", "fourth", "fifth", "sixth"].indexOf(n.toLowerCase()) + 2}) `)
    .replace(/\b(?:a\s+)?(?:couple|pair)\s+of\b|\bboth\b|\bdouble(?=\s+garage)|\bmore\s+than\s+one\b/gi, (all) => `${all} (2)`);

/** How each figure of a home is said, by the word the model writes. */
const FIGURES: Record<string, string> = { bed: BED, bath: BATH, story: "(?:stor(?:y|ies|ey)|level|floor|stairs)", car: "(?:car|garage)" };

/**
 * Whether a number of bedrooms, baths, stories or cars stands in what was said (inFigures), in any order: "three beds",
 * "3BR", "How many bedrooms? Three". One is no figure: "at least one bedroom downstairs" is how "a bedroom" is written.
 */
function figureSaid(n: string, word: string, said: string): boolean {
  if (numberOf(n) === 1) return true;
  const kind = FIGURES[Object.keys(FIGURES).find((k) => word.toLowerCase().startsWith(k)) as string];
  const num = `(?<![\\d.$\\p{L}])${bothWays(n)}(?:\\.0)?(?!\\d|\\.\\d)`;
  return new RegExp(`${num}[^.\\n]{0,25}?${kind}|${kind}[^]{0,60}?${num}`, "iu").test(said);
}

/** "No condos", "no shared walls": a house that stands alone, in other words. */
const NOT_SHARED = "\\b(?:no|not|never|without)\\s+(?:an?\\s+|any\\s+)?(?:condo|town|shar(?:ed|ing)|attached|duplex|apartment)|n['’]t\\s+want\\s+(?:an?\\s+|any\\s+)?(?:condo|town|duplex|apartment)";

/** Every kind of home the model likes to add, with the other words for it. */
const KINDS: [RegExp, RegExp][] = [
  [/^single/i, new RegExp(`single[- ]?fam|\\bSF[HR]s?\\b|${NOT_SHARED}`, "i")],
  [/^detached/i, new RegExp(`detached|separate|stand[- ]?alone|\\bSF[HR]s?\\b|${NOT_SHARED}`, "i")],
  [/^brick/i, /brick/i],
  [/^ranch/i, /ranch|rambler/i],
  [/^waterfront/i, /water[- ]?front|\b(?:on|by|near)\s+the\s+water\b|\b(?:lake|river|beach|ocean|bay)/i],
  [/^(?:turnkey|move)/i, /turn-?key|move(?:d)?[- ](?:right[- ])?in\b|no\s+work|fixer/i],
];

const LONG: Record<string, number> = { day: 1, week: 7, month: 30, quarter: 90, year: 360 };
const TENS: Record<string, number> = { a: 1, an: 1, last: 1, past: 1, previous: 1, half: 0.5, fifteen: 15, eighteen: 18, twenty: 20, "twenty-four": 24, "twenty four": 24, this: 1, thirty: 30, sixty: 60, ninety: 90 };
/** Every stretch of time that was said, in days: "a year", "12 months", "half a year", "the past year", "this month", "in 2026". Not "$1,900 a month", and not "built in 2026". A year is one only when it is the year of the conversation or the one before it. */
const spansSaid = (said: string, year: number) => [
  ...(new RegExp(String.raw`(?<!\b(?:built|replaced|redone|done|remodeled|renovated|updated|installed|bought|born)\s+(?:\S+\s+)?)\b(?:in|during|for|from|of|only)\s+(?:${year}|${year - 1})\b|\b(?:${year}|${year - 1})\s+(?:sales?|comps)\b`, "i").test(said) ? [LONG.year] : []),
  ...[...said.replace(/\ba\s+(year|month)\s+and\s+a\s+half\b/gi, "1.5 $1s").matchAll(new RegExp(`(?<!\\d\\s)\\b(\\d+(?:\\.\\d)?|${COUNT.slice(1).join("|")}|${Object.keys(TENS).reverse().join("|")})[\\s-]+(?:an?\\s+|full\\s+)?(day|week|month|quarter|year)s?\\b`, "gi"))].map((m) => (TENS[m[1].toLowerCase()] ?? numberOf(m[1])) * LONG[m[2].toLowerCase()]),
];

const LIMIT = new RegExp(`(?<=[\\p{L}\\d)])(,?)[ \\t]+(?:(?:ideally|preferably)\\s+)?(?:from|in|within|over|during|for(?:\\s+each\\s+of)?)\\s+(?:about\\s+)?the\\s+(?:(?:last|past|previous)\\s+(?:(${NUMBER}|\\d+|few|several|couple\\s+of)\\s+)?(day|week|month|year)s?|recent\\s+past)(?:\\s+(?:or\\s+(?:so|less)|only))?(?=[\\s.,;:)]|$)(,?)`, "giu");
/** "Since 2016", "since June": a limit in other words. */
const SINCE = new RegExp(`\\bsince\\s+(?:\\d{4}|last|(?:the\\s+)?(?:(?:early|late|mid)[\\s-]+)?(?:${MONTH}|spring|summer|fall|autumn|winter))\\b`, "i");
/** Without its limit such a sentence is not whole: "The data is from the last six months". */
const NEEDS_LIMIT = /\b(?:is|are|was|were|be|been|only|just|not|those|ones|all|and|or|but|than|dat(?:es?|ing)(?:\s+back)?|from|in|of|for|over|with)$/i;

/** A car counts only for a garage: "two car payments" are none. */
const CAR = "car(?=[\\s,-]+(?:(?:attached|detached)\\s+)?(?:garage|carport))";
const ITEM = `(?:${NUMBER}[- ](?:bedroom|bed|bathroom|bath|story|${CAR})|single[- ]family|detached|brick|ranch-style|waterfront|turnkey|move-in[- ]ready)`;
/** "a three-bedroom, two-bath, single-family " with the word behind it. */
const ITEMS = new RegExp(`(\\ban?\\s+)?\\b(${ITEM}(?:(?:,[ \\t]*(?:and[ \\t]+)?|[ \\t]+and[ \\t]+|[ \\t]+)${ITEM})*)(,?[ \\t]+)(\\p{L})(?=(\\p{L}*))`, "giu");
/** No thing that the figure describes: then there is nothing left to stand alone. */
const NO_THING = /^(?:in|on|at|with|without|for|near|and|or|but|by|to|from|of|under|over|that|which|who|is|are|was|were|has|have|had|should|would|will|can|may|must|if|than|plus|as|so|because|behind|between|within|around|close|only)$/i;
/** The words in front of a figure that need it: "at least", "three or", "3-". */
const NEEDS_FIGURE = new RegExp(`(?:\\bat\\s+(?:least|most)|\\bup\\s+to|\\bthan|\\bminimum(?:\\s+of)?|\\bexactly|\\bonly|\\bor|\\b${NUMBER}\\s*(?:to|and|[-–/&+]))\\s*$`, "i");
/** What a sentence leaves out, asks or compares means something else without its word. */
const TURNED = /\b(?:not|no|never|without|whether|instead\s+of|nor|exclud\w*|avoid\w*|skip\w*|omit\w*|ignor\w*|drop\w*|remov\w*|(?:leav\w+|left|rul\w+|tak\w+)(?:\s+\S+){0,3}?\s+(?:out|off)|except|unless|compare[ds]?|versus|vs|than)\b|n['’]t\b/i;
const OR_BEHIND = /^[ \t]*(?:[\p{L}'’-]+[ \t]+){1,3}(?:(?:or|instead\s+of|versus|vs|compared|rather\s+than)\b|(?<!\b(?:that|which|who)\s+(?:\S+\s+)?)(?:(?:(?:is|are|was|were|do|does|did|will|would|should|can|could|must|need)\s+(?:(?:all|both|also)\s+)?)?(?:out|off|not|never|no|excluded)\b(?!\s+of\b)|\p{L}+n['’]t\b))/iu;

const THIS_YEAR = () => new Date().getFullYear();

/** The text without what nobody said, the figures and limits that were taken out, and those that still stand in it, because no whole sentence would be left. */
function sorted(text: string, given: string, year: number): { text: string; gone: string[]; left: string[] } {
  const said = inFigures(given);
  const spans = spansSaid(said, year);
  const gone: string[] = [];
  const left: string[] = [];
  const cut = text.replace(LIMIT, (all: string, before: string, n: string | undefined, unit: string | undefined, after: string, at: number, whole: string) => {
    const vague = !n || /^(?:few|several|couple)/i.test(n);
    const long = unit ? (vague ? 1 : numberOf(n)) * LONG[unit.toLowerCase()] : 0;
    const known = unit
      ? (vague && new RegExp(`\\b(?:last|past|recent|few|several|couple\\s+of)\\s+(?:\\S+\\s+)?${unit}`, "i").test(given)) || (!(vague && n) && spans.some((s) => Math.abs(s - long) <= long * 0.07)) || SINCE.test(given)
      : /\brecent/i.test(given);
    // "The last month of the lease" is no limit.
    if (known || /^\s+of\b/i.test(whole.slice(at + all.length))) return all;
    // "Do not include sales from the last month" and "no home sold in the last six months" say something else without it.
    const limit = all.replace(/^[\s,]+|[\s,]+$/g, "");
    if (NEEDS_LIMIT.test(whole.slice(0, at)) || TURNED.test(whole.slice(0, at).split(/[.!?;\n]/).at(-1) as string) || /^\s*(?:and|or|to)\s+(?:the\s+)?(?:last|past|previous|next|\d)/i.test(whole.slice(at + all.length))) {
      left.push(limit);
      return all;
    }
    gone.push(limit);
    return before ? "" : after;
  });
  const out = cut.replace(ITEMS, (all: string, lead: string | undefined, run: string, gap: string, letter: string, others: string, at: number, whole: string) => {
    const parts = run.split(new RegExp(`(${ITEM.replace(CAR, "car")})`, "iu"));
    const items = parts.filter((_, i) => i % 2);
    const keep = items.map((item) => {
      const m = new RegExp(`^(${NUMBER})[- ](\\p{L}+)`, "iu").exec(item);
      return m ? figureSaid(m[1], m[2], said) : KINDS.some(([is, words]) => is.test(item) && words.test(given));
    });
    if (keep.every(Boolean)) return all;
    const figures = items.filter((item, i) => !keep[i] && new RegExp(`^${NUMBER}[- ]`, "i").test(item));
    const front = whole.slice(0, at).split(/[.!?;\n]/).at(-1) as string;
    if (NO_THING.test(letter + others) || NEEDS_FIGURE.test(front) || (!lead && /,\s*$/.test(front)) || TURNED.test(front) || OR_BEHIND.test(whole.slice(at + all.length - 1))) {
      left.push(...figures);
      return all;
    }
    gone.push(...figures);
    // Each word that stays, with what stood in front of it when another one is in front of it still.
    let stays = "";
    items.forEach((item, i) => { if (keep[i]) stays += (stays ? parts[i * 2] : "") + item; });
    const rest = (stays ? stays + gap : "") + letter;
    // "A" and "an" go by the word that stands behind them now, and a sentence still starts with a capital.
    if (lead) return `${lead[0]}${/^(?:(?!one\b)[aeio]|8|11|18)/i.test(rest) ? "n" : ""} ${rest}`;
    return /^\p{Lu}/u.test(all) ? rest[0].toUpperCase() + rest.slice(1) : rest;
  });
  return { text: out, gone, left };
}

/**
 * A text without what nobody said about a home and without a limit nobody set. "A three-bedroom house" is "a house"
 * when no line gives the bedrooms, and "three sales from the last six months" is "three sales" when nobody named the
 * six months. Where no whole sentence would be left, it stays as the model wrote it. given is everything the model was told,
 * and year the one it was told in.
 */
export function onlySaid(text: string, given: string, year = THIS_YEAR()): string {
  return sorted(text, given, year).text;
}

/** The figures and limits that onlySaid takes out of a text, and roomsToFill out of its title. They never go without a word to the VA. */
export function takenOut(text: string, given: string, year = THIS_YEAR()): string[] {
  const said = inFigures(given);
  const { text: rest, gone } = sorted(text, given, year);
  rest.split("\n").filter(isTitle).forEach((line) => shortTitle(line, said, gone));
  return [...new Set(gone)];
}

const ROOMS = new RegExp(`(?<![\\d.$/])\\b(${NUMBER})[ \\t]+(bedrooms?|bathrooms?|baths?)\\b(?!\\s*\\])`, "giu");
/** "Three or" in front of "four bedrooms". */
const RANGE = new RegExp(`\\b${NUMBER}\\s*(?:to|or|and|[-–])\\s*$`, "i");

/** The figures and limits in a text that nobody said and that onlySaid and roomsToFill leave in it: "three bedrooms", "from the last six months". */
export function stillUnsaid(text: string, given: string, year = THIS_YEAR()): string[] {
  const said = inFigures(given);
  const plain = text.replace(/\[[^\]]*\]/g, "[]");
  return [...new Set([...sorted(plain, given, year).left, ...[...plain.matchAll(ROOMS)].filter((m) => !figureSaid(m[1], m[2], said)).map((m) => m[0])])];
}

/** The line at the head of a draft that names it, or the subject of an email. */
const isTitle = (line: string, i: number, lines: string[]) => /^\s*Subject:/i.test(line) || (i === lines.findIndex((l) => l.trim()) && lines.length > 1 && !/[.?!,]\s*$/.test(line) && !/^\s*(?:bedrooms|bathrooms|baths):/i.test(line));

const LISTED = new RegExp(`(?:,|\\s+with|\\s+and)\\s+(${NUMBER})\\s+(bedrooms?|bathrooms?|baths?)(?=\\s*(?:$|,))`, "giu");
/** A title without the figures nobody said, where one is among the things it lists. gone gets each one. */
function shortTitle(line: string, said: string, gone: string[] = []): string {
  // Twice, for "with three bedrooms and two baths".
  for (let i = 0; i < 2; i += 1) line = line.replace(LISTED, (all, n: string, word: string) => (figureSaid(n, word, said) ? all : (gone.push(`${n} ${word}`), "")));
  return line;
}

/**
 * The same in a first draft: there the number becomes a gap that somebody has to fill in before it goes out. A title
 * gets no gap. It loses the figure where that is one of the things it lists, and else stays as it is.
 */
export function roomsToFill(body: string, given: string): string {
  const said = inFigures(given);
  const gap = (word: string) => `[ADD: number of ${/^bath/i.test(word) ? "bathrooms" : "bedrooms"}]`;
  return body
    .split("\n")
    .map((line, at, lines) => {
      if (isTitle(line, at, lines)) return shortTitle(line, said);
      return line
        .split(/(\[[^\]]*\])/)
        .map((part, i) => (i % 2 ? part : part
          .replace(ROOMS, (all: string, n: string, word: string, from: number, whole: string) => (figureSaid(n, word, said) || RANGE.test(whole.slice(0, from)) ? all : `${gap(word)} ${word}`))
          .replace(new RegExp(`\\b(bedrooms|bathrooms|baths)(:\\s*)(${NUMBER})(?=\\s*(?:$|[,;]))`, "gi"), (all, word: string, colon: string, n: string) => (figureSaid(n, word, said) ? all : `${word}${colon}${gap(word)}`))))
        .join("");
    })
    .join("\n");
}

/* ---------- What was only promised ---------- */

/** How a promise says what a draft calls done. */
const PROMISED: Record<string, string> = {
  booked: "book|schedule|arrange|reserve|set\\s+up|line\\s+up", scheduled: "book|schedule|arrange|set\\s+up", arranged: "book|schedule|arrange|set\\s+up", reserved: "book|reserve",
  confirmed: "confirm", ordered: "order", sent: "send|email|mail|text|forward", done: "do|finish|complete",
};
const DONE = Object.keys(PROMISED).join("|");
/** What may follow a thing in a promise. Another plain word makes it another thing: "the kitchen photos" are not the kitchen. */
const NEXT_WORD = "(?:for|of|on|at|in|to|with|from|about|by|before|after|near|over|through|during|and|or|but|so|as|if|when|while|until|once|since|because|that|which|who|first|again|today|tonight|tomorrow|now|next|this|soon|early|later|right|away|himself|herself|themselves|done|booked|scheduled|arranged|reserved|confirmed|ordered|sent|finished|completed)\\b";
/** A thing with one of these behind it is done, whatever else is promised. */
const FINISHED = `${DONE}|replaced|finished|completed|redone|renovated|remodeled|repaired|fixed|installed|painted`;
const BEHIND_HEAD = /\s+(?:for|of|on|at|in|to|with|from|about|by|before|after|near)\b/i;

/**
 * What a draft calls booked, scheduled, confirmed, sent or done while the only word about it is a promise: "Is the
 * photographer booked? Ask Ruth." name is the User's. notes are the lines the draft was written from. The draft stays as it is.
 */
export function onlyPromised(body: string, notes: string[], name?: string | null): string[] {
  const out: string[] = [];
  const point = (thing: string, done: string) => {
    // "I'm glad the listing photos", "Professional photos": the words from the last article on, or the last word alone.
    const named = thing.trim().split(BEHIND_HEAD)[0].trim();
    const words = (/^(?:.*\s)?(?:the|your|our|my|an?|his|her|their|this|that)\s+(.+)$/i.exec(named)?.[1] ?? named.split(/\s+/).at(-1) ?? "").split(/\s+/);
    const head = words.at(-1)!.toLowerCase();
    if (!/^\p{Ll}{4,}$/u.test(head) || words.length > 4) return;
    const stem = `(?<!\\p{L})${esc(head.replace(/s$/, "").slice(0, 5))}`;
    const about = notes.filter((n) => new RegExp(stem, "iu").test(n) && !/\?\s*$/.test(n));
    const verb = `\\b(?:[Ww]ill|to|can|should|must)\\s+(?:\\S+\\s+){0,3}?(?:${PROMISED[done]})\\b`;
    const promise = new RegExp(`${verb}|\\bwill\\s+(?:have|get)\\b[^.]*\\b(?:${DONE})\\b`, "i");
    // The thing itself is what will be booked, sent or done, not something that comes before or after it.
    const itself = `(?:(?!\\b(?:after|before|until|once|when|while|about|during)\\b)[^.])*?${stem}\\p{L}*(?!['’\\p{L}-]|\\s+(?!${NEXT_WORD})\\p{Ll})`;
    const promised = new RegExp(`${verb}${itself}|\\b[Ww]ill\\s+(?:have|get)\\b${itself}[^.]*\\b(?:${DONE})\\b`, "u");
    const settled = (n: string) =>
      new RegExp(`(?<!\\bwill\\s)\\b(?:is|are|was|were|been|has|have|got|I|we|she|he)\\s+(?:(?!(?:to|not|will)\\b)\\S+\\s+){0,3}?(?:${done === "done" ? FINISHED : DONE})\\b`, "i").test(n) ||
      (!promise.test(n) && !/\b(?:will|asked|wants?|needs?|would|hopes?|plans?|promised)\b/i.test(n) && new RegExp(`\\b(?:${DONE}|${DAY}|${MONTH})\\b`, "i").test(n));
    if (!about.some((n) => promised.test(n)) || about.some(settled)) return;
    const many = /[^s]s$/.test(head);
    out.push(`${done === "sent" ? `${many ? "Have" : "Has"} the ${words.join(" ")} been sent` : `${many ? "Are" : "Is"} the ${words.join(" ")} ${done}`}? Ask ${name?.trim().split(/\s+/)[0] || "the User"}.`);
  };
  for (const clause of body.replace(/\[[^\]]*\]/g, " ").split(/[.!?;:,\n]|\b(?:and|so|because|since|but|while|that)\b/i)) {
    // "Once the photographer is booked" claims nothing.
    if (/\b(?:once|when|if|after|until|unless|whether|before|soon|how|will|to\s+be)\b[^]*\b(?:is|are|been|have)\b/i.test(clause)) continue;
    const is = new RegExp(`^(.+?)\\s+(?:is|are|has\\s+been|have\\s+been)\\s+(?:(?:now|already|all)\\s+)?(${DONE})\\b`, "i").exec(clause);
    if (is) point(is[1], is[2].toLowerCase());
    const did = new RegExp(`\\b(?:I|we)(?:['’]ve|\\s+have)?\\s+(?:(?:now|already|just)\\s+)?(${DONE})\\s+(\\S.*)$`, "i").exec(clause);
    if (did) point(did[2], did[1].toLowerCase());
  }
  return [...new Set(out)];
}

/* ---------- Words a person reads ---------- */

/** Somebody else who could be "the agent": another agent, an office, an agency, a lender, or a person with a listing. */
const OTHERS = /(?<!\bthe\s)\bagents?\b|\b(?:offices?|broker\w*|realty|agency|lenders?|insur\w+|realtors?|seller['’]?s?\s+side|buyer['’]?s?\s+side|other\s+side)\b|\blist(?:s|ed)\b|['’]s\s+listing\b|\blisting\s+(?:is\s+)?(?:held|belongs)\b|\bthe\s+agent\s+(?:for|at|of|who|whose|selling|handling|representing)\b/i;

/**
 * "So the agent can send it" is "so Barbara can send it", in a request or a point for the assistant, where it can only be
 * the User. around is everything the reader sees with the text: when it names somebody else who could be meant, or a home
 * that somebody else may have listed, nothing is replaced. Never for a message, a note or a summary.
 */
const ABOUT_A_HOME = "\\b(?:square\\s+foot(?:age)?|property\\s+tax(?:es)?|lot\\s+size|year\\s+(?:it\\s+was\\s+)?built|showings?|tours?|offers?|open\\s+house|lockbox|keys|availab\\w+|for\\s+sale|on\\s+the\\s+market|under\\s+contract|pending)\\b";
/** What points at a home somebody else has listed: a street address or a fact of a listing. Then "the agent" can be the one who lists it. */
const A_LISTING = /\b\d{1,5}\s+(?:[NSEW]\.?\s+)?(?!(?:Bed|Bath|Condo|Home|House|Sale)[a-z]*\b)(?:\p{Lu}\p{Ll}+|\d+(?:st|nd|rd|th))\b|\b(?:(?:[Aa]sking|[Ll]ist)\s+price|HOA|dues|[Aa]ctive|[Ff]loor\s?plans?|[Dd]isclosures?|[Ll]isting(?!\s+(?:month|appointment|presentation|agreement|shortlist|search)))\b/u;
const SELLS = "(?:(?:has|had|is|was|also)\\b|(?:sold|sent|called|wrote|bought|took|closed|helped|worked|works|posted)\\b|(?:handle|represent|show|manage)(?:s|d|ed)\\b)";
export function herName(text: string, first: string | null | undefined, around = text): string {
  if (!first) return text;
  // Only she fills in a draft that is hers.
  text = text.replace(/\b(until|unless) the agent(?=\s+(?:(?:has|can)\s+)?(?:fill|suppl)(?:s|ed|y|ies|ied)?\b)/g, `$1 ${first}`);
  // What the model calls "the agent's notes" is what it was given, and that is hers.
  if (OTHERS.test(around)) return text;
  text = text.replace(/\b[Tt]he agent(?=['’]s\s+(?:own\s+)?(?:notes|calendar|files?|records)\b)/g, first);
  // "Note expected ranges if the agent wants them", and not "ask Carla if the agent wants to see it".
  text = text.replace(/\bif the agent(?=\s+wants\b)/g, (all, at: number) => (/\b(?:ask|check|confirm|find\s+out|see|know)s?\b/i.test(text.slice(0, at).split(/[.!?;,\n]/).at(-1) as string) ? all : `if ${first}`));
  // "So the agent can see how the five were chosen": the work is done for her, beside a listing too. Not "Ask Carla for it so the agent can review it", and not a visit to the home.
  text = text.replace(/\b(so(?:\s+that)?) the agent(?=\s+can\s+(?:send|review|see(?!\s+(?:it|(?:(?:the|her|his|their)\s+)?(?:\d|(?:home|house|condo|unit|property|place|townhouse)\b))))\b)/g, (all, so: string, at: number) => {
    const before = text.slice(0, at).split(/[.!?;\n]/).at(-1) as string;
    return /\b[Aa]sks?\s+\p{Lu}/u.test(before) || new RegExp(ABOUT_A_HOME, "i").test(before) ? all : `${so} ${first}`;
  });
  if (A_LISTING.test(around)) return text;
  const does = "(?:send|review|share|use|pick|choose|decide|text|email|call|pass|forward|give|show|recommend|quote|answer|talk|ask|meet|fill|supply|tell|make\\s+(?:the|those|these|that)\\s+(?:phone\\s+)?calls?|(?<=\\bso\\s+(?:that\\s+)?the\\s+agent\\s+can\\s+)confirm\\s+(?:them|it|these|those))";
  const she = new RegExp(`(?<!\\b(?:whether|if|ask|asks|asking|confirms?|that|when|which|whom|who|where)\\s)\\b([Tt])he agent(?=\\s+(?:(?:can|could|may|will|wants?\\s+to|needs?\\s+to|has\\s+to|(?<=\\b(?:for|[Rr]eminds?|wants?|needs?)\\s+[Tt]he agent\\s+)to)\\s+(?:then\\s+|also\\s+)?${does}\\b|knows\\b))`, "g");
  return text
    // "Confirm that the agent still plans to send the net sheet". Not beside somebody else by name.
    .replace(/(?<=\b[Tt]hat )the agent(?=\s+(?:still\s+)?plans\s+to\s+(?:send|share|email|text|prepare|draft|write|give)\b)/g, (all, at: number) => (/\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+|\b[Aa]sks?\s+\p{Lu}/u.test(text.slice(0, at)) ? all : first))
    // "Card wording, which the agent must approve". Not a showing or an offer, which a listing agent approves, and not beside somebody else by name.
    .replace(/\b[Tt]he agent(?=\s+(?:must|has\s+to|needs\s+to|should)\s+(?:first\s+)?approve\b([^.!?;\n]*))/g, (all, behind: string, at: number) =>
      new RegExp(ABOUT_A_HOME, "i").test(`${text.slice(0, at).split(/[.!?;\n]/).at(-1)} ${behind}`) || /\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+|\b[Aa]sks?\s+\p{Lu}/u.test(text.slice(0, at)) ? all : first)
    // "Carla Dunn has the keys. The agent will call", "Ask Carla for a time so the agent can show it": then it may be Carla.
    .replace(she, (all, t: string, at: number) => ((t === "T" ? /(?<!\d\s)\b\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+/u : /\b[Aa]sks?\s+\p{Lu}[^.!?]*$/u).test(text.slice(0, at)) ? all : first))
    // "Confirm the $340,000 price ceiling with the agent", and never what the listing agent has: a time for a showing, the lockbox, whether the home is still for sale.
    .replace(new RegExp(`((?:^|[.;,]\\s+|\\b(?:and|then)\\s+)(?:confirm|check|verify|review|discuss)\\s+(?:(?:(?!${ABOUT_A_HOME})[^.;])+?\\s)??with\\s+)the agent(?=\\s*(?:[.,;)]|$)|\\s+(?:the|her|his|(?:that|which)(?!\\s+${SELLS})|whether|what|when|before|after|by|or|so|if|unless|until|first|again|and\\s+then|because|since|about)\\b(?![^.;]*${ABOUT_A_HOME}))`, "gi"), (_, lead: string) => lead + first);
}

/** The line of a draft that says what it is for names her. Every other line of a draft can be a letter to somebody else. */
export const herPurpose = (body: string, first: string | null | undefined) => body.replace(/^[ \t]*Purpose:.*$/gm, (line) => herName(line, first, body));

/** Another agent than the User, in a line of the check list or in the draft it is about. */
const OTHER_AGENT = /\b(?:(?:list|sell|leas|rent|escrow|insuranc|other|their|co-?op|travel)\p{Ll}*|(?:buyer|seller|tenant|landlord|side)s?['’]?s?|\p{Lu}[\p{L}-]+['’]s)\s+agents?\b|\bagents\b|\bagent\s+(?:for|of|at|with|from|on|representing|who)\b|\brealtors?\b|\bbroker\s+for\b|\b(?:listing|seller['’]?s|other)\s+(?:side|office|broker)\b/iu;
/**
 * "Agent phone number and email address to include" is the User's, and so is "the agent's standard cost schedule": by name.
 * Not where the line or the draft it is about knows another agent, nor where given, what the draft was written from, speaks
 * of any agent at all: then nobody can say which one is meant. Never for a name, because the User's is known.
 */
export function herContact(gap: string, first: string | null | undefined, draft: string, given = ""): string {
  if (!first || OTHER_AGENT.test(`${draft}\n${gap}\n${given}`) || /\b(?:agent|broker)\b/i.test(given)) return gap;
  return gap
    .replace(/(?:^|(?<=[.;]\s+))(?:The\s+)?Agent(?:['’]s)?\s+(?=(?:contact\s+details|(?:tele)?phone(?:\s+number)?|cell|email(?:\s+address)?)\b)/g, `${first}'s `)
    .replace(/\bthe\s+agent['’]s\s+(?=(?:own|standard|usual|typical|normal)\s)/g, `${first}'s `);
}

const NOTES = "(?:(?:verified|given|known|client|deal)\\s+)*(?:facts?|notes?|(?:deal|client)\\s+profile|profile)(?:\\s+(?:provided|given)\\b)?";
/** "In the notes from the survey" are somebody's own notes. */
const NOT_HERS = "(?!\\s+(?:from|about|of|on|you|she|he|we|I)\\b)";
const UNCHECKED = "(?:the\\s+|her\\s+)?(?:unverified|unchecked|AI)\\s+(?:AI\\s+)?notes\\b(?:\\s+(?:that\\s+)?(?:nobody\\s+has|not\\s+yet)\\s+checked(?:\\s+yet)?)?";
const FACTS = /\b([Tt])he\s+(?:(?:verified|given|known)[\s_]+)?facts\b(?!:|\s+(?:about|of|on|behind)\b)/g;
const FACTS_IN_A_DRAFT = /\b([Tt])he\s+(?:(?:verified|given|known)[\s_]+facts\b|facts\b(?=\s+(?:do|does|did|say|give|name|list|show|state|mention|include|tell|have|only|provided|given|are\s+(?:not|un\w+))\b)|(?<=\b(?:in|from|by|per)\s[Tt]he\s+)facts\b)(?!:|\s+(?:about|of|on|behind)\b)/g;
/** What is missing, in words for a person. "Pre-photo list: not in the facts" is "Pre-photo list: not known yet". */
export function plainly(text: string, first: string | null | undefined): string {
  return herName(text, first)
    // What the model was given are notes for a person. "The facts about the roof" are its own words.
    // In a letter "stick to the facts" are her words, so there only what says or holds something is meant.
    .replace(first ? FACTS : FACTS_IN_A_DRAFT, "$1he notes")
    .replace(/\brequest\s+and\s+facts\b/g, "request and the notes")
    .replace(/\b(un)?verified[\s_]+facts\b/gi, (_, un?: string) => (un ? "unverified notes" : "notes"))
    .replace(new RegExp(`,?\\s+(?:since|as|because)\\s+(?:the\\s+${NOTES}\\s+(?:do|does)\\s*(?:not|n['’]t)|[^.;,\\d]{0,60}\\bin\\s+the\\s+${NOTES}\\b${NOT_HERS})\\b[^.;,]*`, "gi"), "")
    .replace(new RegExp(`\\bnot\\s+(?:(?:given|stated|listed|named|mentioned|shown|included|provided)\\s+)?in\\s+(?:the|her|his)\\s+${NOTES}\\b${NOT_HERS}(?:\\s+(?:known|given|provided|available|yet|so\\s+far)(?=\\s+(?:yet|so\\s+far)\\b|(?:\\s+(?:known|given|provided|available))?\\s*(?:[.;,)]|$)))*`, "gi"), "not known yet")
    .replace(/\bbut\s+not\s+known\s+yet\b/gi, "but not in the notes")
    // "Confirm which home it is for; the notes do not state it": the half in front says it all.
    .replace(new RegExp(`(^|[.;]\\s+|\\(|:\\s+)the\\s+${NOTES}\\s+(?:do|does)\\s*(?:not|n['’]t)\\s+(?:say|give|state|name|include|mention|show|list|tell)\\s+(?:it|one|them)(?:\\s+yet)?(?=\\s*(?:([.;,)])|$))([.;](?=\\s|$))?`, "gi"), (_, lead: string, end = "", stop = "") => (/^[.;]/.test(lead) && end !== "," ? (lead[0] === "." || !end ? "." : end) : `${lead}${/[(:;]/.test(lead) ? "not" : "Not"} known yet${stop}`))
    .replace(new RegExp(`(^|[.;]\\s+|\\(|:\\s+)the\\s+${NOTES}\\s+(?:do|does)\\s*(?:not|n['’]t)\\s+(?:say|give|state|name|include|mention|show|list|tell)\\s+(?=\\S)`, "gi"), (_, lead: string) => `${lead}${/[(:;]/.test(lead) ? "not" : "Not"} known yet: `)
    // "Since it is recorded only in unverified notes" says that nobody has checked it. That is why it stands in the list.
    .replace(new RegExp(`,?\\s+(?:since|as|because)\\s+[^.;\\d]{0,60}?\\b(?:in|from)\\s+${UNCHECKED}`, "gi"), "")
    .replace(new RegExp(`\\((?!unverified\\b[^()]*from)([^()]*?)\\b${UNCHECKED}([^()]*)\\)`, "gi"), (_, before: string, after: string) => {
      // "(beth@foss.example, from unverified notes)" and "(unverified notes say 2019)" keep what they tell.
      const told = before.replace(/(?:[,;]?\s*\b(?:which|and|is|are|was|were|comes?|came|recorded|noted|stated|taken|only|in|from|per|by|according\s+to))+\s*$/i, "").replace(/[\s,;]+$/, "") || (/^\s+(?:say|give|show|list|name|have|mention)\s+(.+)$/i.exec(after)?.[1] ?? "");
      return /[\d@]|\S\s+\p{Lu}/u.test(told) ? `(${told}${/\bunverified\b/i.test(told) ? "" : ", unverified"})` : "(unverified)";
    })
    .replace(new RegExp(`\\b(?:(is|are|was|were)\\s+(?:\\p{L}+\\s+){0,2}?(?:in|from)|(comes?)\\s+(?:only\\s+)?from)\\s+${UNCHECKED}`, "giu"), (_, be?: string, come?: string) => `${be ?? (/s$/i.test(come!) ? "is" : "are")} unverified`)
    .replace(new RegExp(`(\\S+)\\s+came\\s+from\\s+${UNCHECKED}`, "gi"), (_, of: string, at: number, whole: string) => `${of} ${(of.toLowerCase() === "which" ? /[^s]s,?\s*$/.test(whole.slice(0, at)) : /^and$/i.test(of)) || /(?<!^th)[^s]s,?$|^these$|^they$/i.test(of) ? "are" : "is"} unverified`)
    .replace(new RegExp(`(\\bunverified),?(?:\\s+and)?\\s+(?:are\\s+unverified|(?:came\\s+)?from\\s+${UNCHECKED})`, "gi"), "$1")
    .replace(new RegExp(`,?\\s+(?:in|from)\\s+${UNCHECKED}`, "gi"), "")
    // What the model was given has names no screen has.
    .replace(/\b(?:deal|client)\s+profile(?:\s+(is|has|lists|says|shows|gives)\b)?/gi, (_, does?: string) => `client's notes${does ? ` ${/^is$/i.test(does) ? "are" : /^has$/i.test(does) ? "have" : does.slice(0, -1)}` : ""}`)
    .trim();
}

/** Somebody outside has to answer it: "Carla Dunn must answer this", "Only Joan can say", "(Beth to answer)". */
const ANSWERS = "(?:answer|confirm|say|tell|decide|know)s?";

/** Who can be asked, behind "the": "the painter", "the title company". A listing, a page and a number answer nobody. */
const PERSON = "(?:(?:seller|buyer|client|lender|owner|stager|painter|photographer|inspector|contractor|plumber|roofer|electrician|builder|appraiser|broker|realtor|attorney|lawyer|officer|manager|tenant|renter|landlord|neighbor|insurer|mover|cleaner|landscaper|surveyor|engineer|handyman|vendor|sister|brother|mother|father|son|daughter|husband|wife)s?|(?:listing|insurance|other|buyer['’]?s|seller['’]?s)\\s+agent|office|company|bank|couple|family|HOA|association)";
/** Words with a capital that are nobody's name. */
const THINGS = "(?:The|An?|This|That|It|Assistant|VA|MLS|Listing|County|City|State|Town|Public|Price|Square|Year|Tax|Lot|Number|Bedrooms?|Bathrooms?|Address|Date|Zillow|Redfin|Agent|Disclosures?|Contract|Lease|Offer|Flyer|Letter|Report|Survey|Deed|Appraisal|Title|Email|Message|Text|Draft|Headline|Photos?)\\b";
/** What the assistant can always look at: the listing, the MLS, the county's page. So does a point that names the assistant. */
const CHECKABLE = /\b(?:the\s+assistant|MLS|county\s+(?:\p{L}+\s+)?(?:site|page|website|records?)|(?:permit|public)\s+records?)\b|\bthe\s+listing\b(?!\s+(?:agent|office|broker))/iu;

const words = (text: string) => [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\d/.test(w) || (w.length > 3 && !/^(?:whether|which|what|when|will|would|could|should|this|that|these|those|their|them|they|with|from|have|does|been|before|after|about|only|must|also|your|there|where|than|then|into|each|please)$/.test(w))).map((w) => w.slice(0, 5)))];

/**
 * What the assistant can check before the delivery. A point the text itself asks about goes, and so does one that only
 * somebody outside can answer. The User is not outside: name is hers.
 */
export function toCheck(gaps: string[], body: string, name: string | null | undefined): string[] {
  const her = name?.trim().split(/\s+/)[0];
  const not = her ? `(?!${esc(her)}(?!\\p{L}))` : "";
  const outside = `${not}(?:(?!${THINGS})\\p{Lu}[\\p{L}'’-]+(?:\\s+(?:\\p{Lu}[\\p{L}'’-]+|and))*|[Tt]he(?:\\s+(?!public\\b|county\\b|city\\b|state\\b)\\p{Ll}+){0,2}\\s+${PERSON}|[Ss]he|[Hh]e|[Tt]hey)`;
  const theirs = new RegExp(
    `\\b[Oo]nly\\s+${outside}\\s+(?:can|could|will|would|may)?\\s*${ANSWERS}\\b` +
      `|(?:^|[.;:(,]\\s*|\\b(?:which|so|and|but)\\s+)${outside}\\s+(?:must|has\\s+to|have\\s+to|needs?\\s+to|will\\s+have\\s+to|is\\s+asked\\s+to|are\\s+asked\\s+to|would|to)\\s+${ANSWERS}\\b`,
    "u",
  );
  // The sentences that ask, in a letter as well as on a call sheet.
  const asked = words(body.split(/(?<=[.?!])\s+|\n/).filter((s) => /\?/.test(s) || /^\W*(?:Please|Could|Can|Would|Ask|Whether|Let me know)\b/.test(s)).join(" "));
  return gaps.filter((gap) => {
    if (CHECKABLE.test(gap)) return true;
    if (theirs.test(gap)) return false;
    const open = /^(?:Whether|If|Which|What|When|How|Who|Why)\b/.test(gap);
    const of = words(gap.replace(/\([^)]*\)/g, " "));
    return !of.length || !asked.length || of.filter((w) => asked.includes(w)).length / of.length < (open ? 0.6 : 0.85);
  });
}
