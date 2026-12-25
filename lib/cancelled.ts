/* A request that a VA or an admin cancelled, with the reason. The server writes the line, and the User's thread reads it in two parts. */

/** The most a reason holds. */
export const REASON_MAX = 500;

export const cancelledLine = (first: string, reason: string | null): string => `${first} cancelled this request${reason ? `: ${reason}` : "."}`;

/** The line without the reason, and the reason in the words it was given. Null for a line that carries none. */
export function cancelledFor(line: string): { line: string; reason: string } | null {
  const m = /^([^\s:"]+ cancelled this request): ([\s\S]+)$/.exec(line);
  return m && { line: `${m[1]}.`, reason: m[2] };
}
