/* One note of a User about several clients. No model reads it: her assistant puts each part with its client. */

/** What the choice of a client holds in the form for it. */
export const SEVERAL = "several";

/** The request it becomes, on the card that holds what is about no client. */
export const SEVERAL_TITLE = "Notes about several clients";

/** The most a request keeps as its details. */
const DETAILS = 2000;

/** What goes in the details, and the text that has to go as a file because it is too long for them. */
export function severalWords(text: string, from: string | null): { details: string | null; file: string | null } {
  const words = text.trim();
  const whole = [from, words].filter(Boolean).join("\n\n");
  return whole.length <= DETAILS ? { details: whole || null, file: null } : { details: from, file: words };
}

/** How it is finished: there is no file to deliver. */
export const partsPut = (first: string): string => `${first} put each part with its client.`;

export const PARTS_PUT = / put each part with its client\.$/;

/** No first draft is written for these: a watch has its own, and here there is nothing to write. */
export const noDraft = (requestedVia: string | null | undefined): boolean => requestedVia === "watch" || requestedVia === SEVERAL;
