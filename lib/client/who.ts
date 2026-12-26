/**
 * The people a User reads about, by first name. A name on her screen is the name of the person who did the thing. Her
 * assistant is the VA of her earliest assignment. One without an assistant never reads of one.
 */

/** The first name of somebody, or null when there is nobody. Whether she has an assistant is asked with this too. */
export const firstName = (whole: string | null | undefined): string | null => whole?.trim().split(/\s+/)[0] || null;

/** Who did something at Notique, at the start of a sentence. `name` is null when that person is not known any more. */
export const whoActed = (name: string | null | undefined, assistant: string | null | undefined): string => firstName(name) ?? (assistant ? "Your assistant" : "Notique");

/** The button that hands a request over. `assistant` is a first name here and below. */
export const sendTo = (assistant: string | null): string => (assistant ? `Send to ${assistant}` : "Send request");

/** The suggested follow-ups, on home and on the client page: they are the assistant's offers. */
export const offers = (n: number, assistant: string | null): string => (assistant ? `${assistant} can do ${n === 1 ? "1 thing" : `${n} things`} for you` : n === 1 ? "1 suggested follow-up" : `${n} suggested follow-ups`);

/** What the screen says once it went. */
export const sentTo = (assistant: string | null): string => (assistant ? `Sent to ${assistant}.` : "We have it.");

/** A file the site cannot take. */
export const tooBigFor = (assistant: string | null, file: string): string => (assistant ? `"${file}" is too big. Ask ${assistant} how to send it.` : `"${file}" is too big to send here.`);

/** "Ana", "Ana and Ben", "Ana, Ben and Cy". */
export function names(list: string[]): string {
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** A line that begins with the name of the one who reads it says "You" there: "You are checking". */
export const toReader = (line: string, reader: string[]): string => {
  const name = reader.find((n) => n && line.startsWith(`${n} `));
  return name ? `You ${line.slice(name.length + 1)}`.replace(/^You is /, "You are ") : line;
};
