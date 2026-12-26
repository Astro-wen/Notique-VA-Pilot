/** Finished work as the User takes it: what the phone's share sheet gets, and whether a file is named as its request. */

/** A finished text for the share sheet. An email that begins with its subject gives it as the title, so a text message never says "Subject:". */
export function shareOf(text: string): { title?: string; text: string } {
  const m = /^\s*subject:[^\S\n]*([^\n]*)\n([\s\S]*)$/i.exec(text);
  const rest = m?.[2].trim();
  // With nothing under it, that line is all there is to send.
  if (!m || !rest) return { text };
  const title = m[1].trim();
  return title ? { title, text: rest } : { text: rest };
}

/** The most the name of a text saved in the app holds, as the server cuts it. */
export const NAME_MAX = 100;
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Whether a file says the same as its request: an ending such as ".pdf" and the signs a file cannot have make no difference. */
export function namedAs(file: string, request: string): boolean {
  const name = file.replace(/\.[a-z][a-z0-9]{1,4}$/i, "");
  const [a, b] = [letters(name), letters(request)];
  return !!a && (a === b || (name.length >= NAME_MAX && b.startsWith(a)));
}
