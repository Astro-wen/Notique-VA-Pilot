const plain = (text: string) => text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');

/** Whether every word that was typed is somewhere in this text. Capitals do not count. */
export function hasWords(text: string, typed: string): boolean {
  const all = plain(text);
  return plain(typed).split(/\s+/).every((word) => all.includes(word));
}
