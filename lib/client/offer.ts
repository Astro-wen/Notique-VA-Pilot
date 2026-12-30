/** The words in which home names what the assistant offers for a client. */
import type { AmountPart } from "./amounts";
import { offers } from "./who";
import { numbersHeld } from "./words";

/* A title was not written to stand after "can", so it does only where that certainly reads right:
   "Rosalind can compare two lenders". Any other title keeps its own words behind a colon, which is longer and never wrong. */

/** The User speaks in it, or somebody is spoken to: "Remind me on Friday". */
const SPOKEN = /\b(?:i|me|my|mine|myself|we|us|our|ours|ourselves|you|your|yours|yourself)\b/i;

/** It holds a question, a list, a remark after a dash, or more than one sentence. */
const BROKEN = /[:;?!…\n]|\.[.\s]|\s[-–—]+\s/;

/** Words that begin with a capital in a heading only: "Compare Three Lenders for the Hartleys And Their Son". */
const HEADING = /\s(?:And|At|By|For|From|Of|Or|To|With)\s/;

/** First words that are only a verb. After "send" and "find" a name or a thing without an article reads as well. */
const VERB = /^(?:arrange|assemble|ask|collect|compare|compile|confirm|create|extend|find|gather|organize|prepare|pull|remind|reschedule|send|summarize|tell|translate|verify|write)\s+(?=\S)/;

/** What makes such a word the first half of a thing, or leaves it without one: "Pull tab flyers", "Ask price history", "Write up of the visit". */
const NOT_AFTER_VERB = /^(?:about|again|all|and|are|as|at|away|back|before|by|calls?|cords?|down|for|from|has|if|in|into|is|lists?|of|off|on|only|or|out|over|prices?|quotes?|requests?|sheets?|tabs?|tales?|to|together|up|ups|vs|was|were|with|without)(?![\w'’])/i;

/** The other things that begin with such a word: "Send button does not work", "Ask rate for 12 Oak Street". */
const THING = /^(?:ask\s+(?:amount|rate)|compare\s+(?:chart|feature|tool)|extend\s+stay\s+hotels?|pull\s+(?:chain|handle|through)|send\s+(?:button|(?:date|time)\s+for)|translate\s+app)(?![\w'’])/;

/** First words that can be a thing as well: "Order the sign" reads on, "Order for the sign" does not. */
const EITHER = /^(?:add|book|build|buy|call|cancel|check|clean|contact|draft|email|estimate|file|fix|get|help|hire|invite|list|look|make|meet|message|move|offer|order|paint|pick|plan|post|print|put|read|rent|report|request|research|reserve|review|schedule|search|set|share|shortlist|sort|text|track|update|upload|wash)\s+(?:the|an?|both|these|those|whether)\s/;

/** "Email the buyer sent", "Estimate the roofer promised": the first word is the thing after all. */
const GIVEN = /^\S+\s+(?:the|an?|both|these|those)\s+(?:\S+\s+){1,3}?(?:chose|gave|got|had|has|is|left|made|needs|sent|told|wants|was|wrote|\w*[^\We]ed)(?:\s|$)/i;

/** The same without a word above: "Fix the plumber did last week", "Offer the seller will accept". Words that also follow a thing, such as "sold" and "found", are not here. */
const DID = /^\S+\s+(?:the|an?|both|these|those)\s+(?:\S+\s+){1,3}?(?:came|cannot|can't|did|does|drew|forgot|goes|hung|keeps|knew|lent|offers|owes|pays|put\s+(?:in|up)|ran|saw|says|took|went|will|won't|would)\s+\S/i;

/** The same with a number, for the words that are not counted themselves: "Draft two" is a second draft. */
const COUNTED = /^(?:book|buy|get|hire|list|order|print|request|research|reserve|schedule|shortlist)\s+(?:two|three|four|five|six|seven|eight|nine|ten)\s+(?!(?:and|at|by|for|from|has|in|is|of|on|or|to|was|with|are|arrived|came|did|had|needs?|starts|still|went|were|will)\s)\S/;

/** Two words that are a verb together. */
const PAIR = /^(?:ask\s+(?:about|for|if)|check\s+(?:how|if|what|when|which|who)|find\s+out|follow\s+up\s+(?:about|on|with)|look\s+up(?!\s+tables?\b)|(?:pick|set)\s+up\s+(?:the|an?)|write\s+to)\s+\S/;

/** "Call Marta about the key". "Call Thursday about the key", "Email Template to the lender" and "Email Marta sent" are things. */
const PERSON = /^(?:call|contact|email|message|text)\s+(?=[A-Z])(.+)/;
const NAME = /^[A-Z][\w'’]*[a-z](?:\s+[A-Z][\w'’]*[a-z])?\s+(?:about|to|the|an?|whether|if)\s/;
const NO_NAME = /^(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|June|July|August|September|October|November|December)\b|\b(?:Address|Back|Blast|Campaign|Cent(?:er|re)|Copy|Details|Draft|Follow|History|Info|Information|Invitation|Invite|Lists?|Logs?|Messages?|Notes?|Numbers?|People|Person|Points|Records?|Reminders?|Repl(?:y|ies)|Requests?|Responses?|Schedule|Scripts?|Sheets?|Signature|Summary|Templates?|Thread|Times?|Updates?)\b/;

/** Things that begin like a call to somebody: "Contact Form to the website", "Email Buyer Newsletter to the past clients". */
const NOBODY = /^(?:[A-Z]\S*\s+)?(?:Alert|Blurb|Board|Card|Chain|Form|Newsletter|Recording)\b/;

/** As it stands in the middle of a sentence. */
const begun = (text: string) => text.trimStart().replace(/^./, (c) => c.toLowerCase());

/** Whether a title certainly reads on after "can". */
export function readsOn(title: string): boolean {
  const said = begun(title);
  // "CALL the lender" is none of the words below, and "Get HOA PAPERS FOR OAK ST" has more capitals than small letters.
  if (SPOKEN.test(said) || BROKEN.test(said) || HEADING.test(said) || said.replace(/[^A-Z]/g, "").length > said.replace(/[^a-z]/g, "").length) return false;
  if (PAIR.test(said)) return true;
  if (VERB.test(said)) return !NOT_AFTER_VERB.test(said.replace(VERB, "")) && !THING.test(said);
  if (EITHER.test(said)) return !GIVEN.test(said) && !DID.test(said);
  const who = PERSON.exec(said)?.[1];
  return COUNTED.test(said) || (!!who && NAME.test(who) && !NO_NAME.test(who) && !NOBODY.test(who));
}

/** Only the words, each between two blanks, so a name is found whole: "Al" is not in "call". Accents do not count: "José" is also "Jose". */
const spaced = (text: string) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).join(" ")} `;

/** The line of a client: the first offer by its title, struck as on the client's page, and how many more there are. Several whose first does not read on are counted. */
export function offerLine(assistant: string | null, offer: { title: string; title_parts?: AmountPart[] }, count: number, user?: string): AmountPart[] {
  // "Rosalind can ask Rosalind" is no sentence either, and on the home of Everett "Rosalind can remind Everett" speaks past the one who reads it.
  const on = !!assistant && readsOn(offer.title) && ![assistant, user].some((name) => name && spaced(offer.title).includes(spaced(name)));
  if (!on && count > 1) return [{ text: offers(count, assistant) }];
  const parts = (offer.title_parts ?? [{ text: offer.title }]).map((p) => ({ ...p }));
  if (!on) return numbersHeld([{ text: assistant ? `${assistant} can do this for you: ` : "Suggested follow-up: " }, ...parts]);
  parts[0].text = begun(parts[0].text);
  if (count > 1) {
    const last = parts[parts.length - 1];
    if (last.now === undefined) last.text = last.text.trimEnd().replace(/\.$/, "");
    parts.push({ text: ` and do ${count - 1} other ${count === 2 ? "thing" : "things"}` });
  }
  return numbersHeld([{ text: `${assistant} can ` }, ...parts]);
}
