import type { FileRow } from "@/lib/types";

/*
 * The files that were to go with a request and are not on it yet, kept on the device until each has arrived. The page can go
 * away while one is on its way, and then nobody else knows that it was there.
 */
const KEY = "notique.request.files";
const KEEP_MS = 14 * 24 * 3600 * 1000;

export interface FilesLeft {
  /** path: it is uploaded, and only the answer that it stands on the request is missing. */
  left: { name: string; path?: string }[];
  /** The paths of those that did arrive with it. */
  here: string[];
  /** The request was opened since, and said so. */
  told?: boolean;
}

/** On their way from this page at this moment. Nothing is missing yet. */
const going = new Set<string>();
const keyOf = (user: string, task: string) => `${user}:${task}`;
export function filesGoing(user: string, task: string, on: boolean) {
  if (on) going.add(keyOf(user, task));
  else going.delete(keyOf(user, task));
}

function all(): Record<string, FilesLeft & { at: number }> {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, FilesLeft & { at: number }>;
    return Object.fromEntries(Object.entries(kept ?? {}).filter(([, x]) => Array.isArray(x?.left) && Array.isArray(x.here) && Date.now() - x.at < KEEP_MS));
  } catch {
    return {};
  }
}

export function readFilesLeft(user: string, task: string): FilesLeft | null {
  return going.has(keyOf(user, task)) ? null : (all()[keyOf(user, task)] ?? null);
}

export function keepFilesLeft(user: string, task: string, files: FilesLeft | null) {
  const kept = all();
  delete kept[keyOf(user, task)];
  if (files?.left.length) kept[keyOf(user, task)] = { ...files, at: Date.now() };
  try {
    if (Object.keys(kept).length) window.localStorage.setItem(KEY, JSON.stringify(kept));
    else window.localStorage.removeItem(KEY);
  } catch {
    /* Storage can be full or switched off. Then only the form itself says it. */
  }
}

/** What the row of a request says until the User opens it. Of one that was uploaded already only the request itself knows. */
export function untold(user: string, task: string): string[] {
  const kept = readFilesLeft(user, task);
  return kept && !kept.told ? kept.left.filter((l) => !l.path).map((l) => l.name) : [];
}

/** Which of them are still missing, held against what stands on the request. Whatever the User added since takes the place of one. */
export function stillLeft({ left, here }: FilesLeft, files: Pick<FileRow, "name" | "path" | "uploaded_role">[]): string[] {
  const since = files.filter((f) => f.uploaded_role === "agent" && f.path && !here.includes(f.path));
  let missing = left.filter((l) => !since.some((f) => f.path === l.path));
  let sure = true;
  for (const f of since.filter((x) => !left.some((l) => l.path === x.path))) {
    const same = missing.findIndex((l) => l.name === f.name);
    sure = sure && same >= 0;
    missing = missing.filter((_, i) => i !== (same < 0 ? 0 : same));
  }
  // Under another name nobody can say which of them it was.
  return missing.map((l) => (sure ? l.name : ""));
}

/** What stands on the request, and on its row. */
export const didNotGo = (names: string[]): string => `${names.length === 1 ? (names[0] ? `"${names[0]}"` : "1 file") : `${names.length} files`} did not go through.`;
