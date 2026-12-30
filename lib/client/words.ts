import type { AmountPart } from "./amounts";

const plain = (text: string) => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');

/** A list can be searched from this many rows on. */
export const MANY = 10;

/** Whether every word that was typed is somewhere in this text. Capitals do not count. */
export function hasWords(text: string, typed: string): boolean {
  const all = plain(text);
  return plain(typed).split(/\s+/).every((word) => all.includes(word));
}

/** Everything a title can be found by: its own words, and the amounts that count now where one has changed. */
export const titleWords = (t: { title: string; title_parts?: AmountPart[] }): string => [t.title, ...(t.title_parts ?? []).flatMap((p) => p.now ?? [])].join(" ");

/** Parts of one line as they are shown, with each number held to the word after it, so that no line ends between "74" and "Juniper Road". */
export function numbersHeld(parts: AmountPart[]): AmountPart[] {
  const whole = parts.map((p) => p.now || p.text).join("");
  const held = whole.replace(/(?<!\S)([$#]?\d(?:\S*[\w%])?) (?=\S)/g, "$1\u00a0");
  let at = 0;
  return parts.map((p) => {
    const shown = held.slice(at, (at += (p.now || p.text).length));
    return p.now ? { ...p, now: shown } : { ...p, text: shown };
  });
}
