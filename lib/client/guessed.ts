/* Whether a person is a man or a woman, said in a note though the conversation never says it. */

const HE = { says: ["he", "him", "his", "himself"], names: "mr sir man men gentleman gentlemen guy boy husband brother father dad daddy son uncle nephew grandfather grandpa grandson boyfriend stepfather stepdad stepson stepbrother" };
const SHE = { says: ["she", "her", "hers", "herself"], names: "mrs ms ma'am woman women lady ladies girl wife sister mother mom mommy mum daughter aunt niece grandmother grandma granddaughter girlfriend stepmother stepmom stepdaughter stepsister" };
/** A recording can be in another language, which has its own words for he and she. */
const ENGLISH = /\b(?:the|and|is|are|to|you|of|for|my|we|it|in|on|by|want|will|have|with|at)\b/i;
const wordsOf = (text: string) => new Set(text.toLowerCase().replace(/’/g, "'").match(/\p{L}+(?:'am\b)?/gu) ?? []);

/**
 * The words he, him, his and himself, or she, her, hers and herself, that a text holds while the conversation holds
 * none of that group: such a word is a guess. When both speak of a brother, "he" may be the brother, so nothing is said
 * of it. "His brother" is never the brother himself.
 */
export function guessedIn(text: string | null | undefined, lines: { speaker: string; text: string }[]): string[] {
  const conversation = lines.map((l) => `${l.speaker}: ${l.text}`).join("\n");
  if (!text || !ENGLISH.test(conversation)) return [];
  const [said, here] = [wordsOf(conversation), wordsOf(text)];
  const found = [HE, SHE].flatMap(({ says, names }) => {
    if (says.some((w) => said.has(w))) return [];
    const theirs = names.split(" ").filter((n) => [said, here].every((of) => of.has(n) || of.has(`${n}s`)));
    return [...text.matchAll(new RegExp(`(?<![\\p{L}'’])(${says.join("|")})(?![\\p{L}])`, "giu"))]
      .filter((m) => !theirs.length || new RegExp(`^\\s+(?:\\p{L}+\\s+){0,2}?(?:${theirs.join("|")})s?(?!\\p{L})`, "iu").test(text.slice(m.index + m[0].length)))
      .map((m) => ({ at: m.index, word: m[1].toLowerCase() }));
  });
  return Array.from(new Set(found.sort((a, b) => a.at - b.at).map((f) => f.word)));
}

/** "her", or "her" and "she": the words as a sentence names them. */
export const quoted = (words: string[], last: string): string => words.map((w) => `"${w}"`).join(", ").replace(/, (?="[^"]*"$)/, ` ${last} `);

/** What is said of a marked word, on a note, a summary and a draft. */
export const nobodySaid = (words: string[]): string => `Check ${quoted(words, "or")}. Nobody said ${words.length > 1 ? "them" : "it"}.`;

/** The text in parts, with each of these words marked. */
export function markedIn(text: string, words: string[]): { text: string; guess: boolean }[] {
  if (!words.length) return [{ text, guess: false }];
  return text.split(new RegExp(`(?<![\\p{L}'’])(${words.join("|")})(?!\\p{L})`, "giu")).map((part, i) => ({ text: part, guess: i % 2 === 1 })).filter((p) => p.text);
}
