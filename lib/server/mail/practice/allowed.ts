/**
 * Whether the practice mailbox may be used here. Its mail is invented, and on the live site it would file invented
 * clients into a real User's record. So it is off there unless the owner sets PRACTICE_MAIL to "on".
 */
export function practiceMailAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV !== "production" || env.PRACTICE_MAIL?.trim() === "on";
}

export const PRACTICE_MAIL_OFF = "Practice email is off on the live site.";
