/**
 * Whether the practice mailbox may be used here. Its mail is invented, and on a deployed site it would file invented
 * clients into a real User's record. So every production build has it off, a preview included, unless PRACTICE_MAIL is "on".
 */
export function practiceMailAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.PRACTICE_MAIL?.trim() === "on" || env.NODE_ENV !== "production";
}

export const PRACTICE_MAIL_OFF = "Practice email is off.";
