/* The hour a User gave with the day she needs something by. It is kept beside that day, in the same row of the log, written as a sentence writes it. */

/** "3 PM", "9:30 AM" or "noon" for what a time field holds, "15:00". Null for no hour, undefined for anything else. */
export function hourSaid(value: unknown): string | null | undefined {
  if (value === null || value === "") return null;
  const m = typeof value === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  if (!m) return undefined;
  const hour = Number(m[1]);
  if (hour === 12 && m[2] === "00") return "noon";
  return `${hour % 12 || 12}${m[2] === "00" ? "" : `:${m[2]}`} ${hour < 12 ? "AM" : "PM"}`;
}

const firstOf = (name: string) => name.split(" ")[0] || "User";

/** What the thread says when only the hour changed. */
export const hourChanged = (name: string, hour: string | null) => (hour ? `${firstOf(name)} set the hour to ${hour}.` : `${firstOf(name)} removed the hour.`);

/** A line about a day, with its hour: "Wren set the day to Friday, December 25 at 3 PM." */
export const withHour = (line: string, hour: string | null | undefined) => (hour ? line.replace(/\.$/, ` at ${hour}.`) : line);
