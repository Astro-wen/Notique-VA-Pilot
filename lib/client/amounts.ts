/* A price that changed after a request was written. The request keeps its words, so a screen marks the older amount
   in them and says the new one behind it. Nothing stored changes. */
import type { ChangedSince } from "@/lib/types";

/** $615,000   $1.2 million   $615K */
const AMOUNT = /\$\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s?(?:million|thousand)\b|\s?[kKmM]\b)?/g;

/** The same number for "$615,000" and "$615K". */
function worth(amount: string): number {
  const times = /m(?:illion)?$/i.test(amount) ? 1e6 : /(?:k|thousand)$/i.test(amount) ? 1e3 : 1;
  return Math.round(parseFloat(amount.replace(/[$,\s]/g, "")) * times * 100);
}

/** The amounts a text names, each once, by what they are worth. */
const amounts = (text: string) => new Map([...text.matchAll(AMOUNT)].map((m) => [worth(m[0]), m[0]]));

/** The older amounts that certainly have a new one: the two sentences of a change differ in that one amount, and no other change names it. */
function replaced(changes: ChangedSince[]): Map<number, string> {
  const found = new Map<number, string>();
  for (const change of changes) {
    if (!change.before) continue;
    const before = amounts(change.before);
    const now = amounts(change.statement);
    const gone = [...before.keys()].filter((a) => !now.has(a));
    const come = [...now].filter(([a]) => !before.has(a));
    if (gone.length !== 1 || come.length !== 1) continue;
    if (changes.some((c) => c !== change && amounts(`${c.before ?? ""} ${c.statement}`).has(gone[0]))) continue;
    found.set(gone[0], come[0][1]);
  }
  return found;
}

export interface AmountPart {
  text: string;
  /** Set on an older amount: what stands in its place now. */
  now?: string;
}

/**
 * A text in parts, with each amount marked that one of the listed changes has replaced. A sentence that already says
 * the new amount is left as it is: "from $615,000 to $599,000" is right.
 */
export function amountParts(text: string, changes: ChangedSince[] | null | undefined): AmountPart[] {
  const news = replaced(changes ?? []);
  const parts: AmountPart[] = [];
  let plain = "";
  for (const sentence of news.size ? text.split(/(?<=[.!?]\s|\n)/) : [text]) {
    const said = amounts(sentence);
    let at = 0;
    for (const m of news.size ? sentence.matchAll(AMOUNT) : []) {
      const now = news.get(worth(m[0]));
      if (!now || said.has(worth(now))) continue;
      plain += sentence.slice(at, m.index);
      if (plain) parts.push({ text: plain });
      plain = "";
      parts.push({ text: m[0], now });
      at = m.index + m[0].length;
    }
    plain += sentence.slice(at);
  }
  if (plain) parts.push({ text: plain });
  return parts;
}
