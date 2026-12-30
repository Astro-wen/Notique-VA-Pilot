/** A line cut at the words that are searched, for the marks in a transcript. Capitals do not count. An empty search finds nothing. */
export function foundIn(text: string, words: string): { text: string; found: boolean }[] {
  if (!words) return [{ text, found: false }];
  const safe = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Every second piece is a match.
  return text
    .split(new RegExp(`(${safe})`, "gi"))
    .map((piece, i) => ({ text: piece, found: i % 2 === 1 }))
    .filter((p) => p.text);
}
