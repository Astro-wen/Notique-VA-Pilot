/* What a dialog asks before something that was typed or chosen in it is lost. */

export const WORDS_LOST = "Leave without saving? What you typed here will be lost.";

/** The question for what would be lost, or false when nothing would be. */
export function asksToLeave({ words, file }: { words?: boolean; file?: boolean }): string | false {
  if (words && file) return "Leave without saving? What you typed and the file you chose will be lost.";
  if (file) return "Leave without saving? The file you chose will be lost.";
  return words ? WORDS_LOST : false;
}
