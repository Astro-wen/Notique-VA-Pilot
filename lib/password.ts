/** What is wrong with a new password, in the words under its field, or null. The sign in service takes 72 bytes at most: an accented letter counts as two. */
export function passwordProblem(value: string): string | null {
  if (value.length < 8) return "Use at least 8 characters.";
  if (value.length > 72) return "Use at most 72 characters.";
  if (new TextEncoder().encode(value).length > 72) return "This password is too long. Use a shorter one.";
  return null;
}
