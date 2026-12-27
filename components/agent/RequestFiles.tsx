"use client";
import { useRef } from "react";
import { didNotGo, readFilesLeft } from "@/lib/client/filesLeft";
import { withChosen } from "@/lib/client/requestFiles";
import { useSession } from "../Session";
import { Button } from "../ui";

/** On the row of a request, until the User opens it: a file that was to go with it never arrived. */
export function FilesNotThrough({ taskId }: { taskId: string }) {
  const { me } = useSession();
  const kept = readFilesLeft(me?.profile.id ?? "", taskId);
  // Of one that was uploaded already only the request itself knows.
  const names = kept && !kept.told ? kept.left.filter((l) => !l.path).map((l) => l.name) : [];
  return names.length ? <span className="mt-0.5 block text-[13px] text-warn pointer-coarse:text-sm [overflow-wrap:anywhere]">{didNotGo(names)}</span> : null;
}

/** The photos and files that go with a new request: a quiet button, and what was chosen by name. Without `onProblem` nothing more can be chosen. */
export function RequestFiles({ files, assistant, busy, problem, onChange, onProblem }: { files: File[]; assistant: string | null; busy?: boolean; problem?: string | null; onChange: (files: File[]) => void; onProblem?: (problem: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      {files.length ? (
        <ul className="divide-y divide-line rounded-md border border-line">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-3 pl-3 text-sm">
              <span className="min-w-0 flex-1 truncate py-2">{f.name}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={`Remove ${f.name}`}
                onClick={() => {
                  onProblem?.(null);
                  onChange(files.filter((_, j) => j !== i));
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {onProblem ? (
        <>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            onChange={(e) => {
              const next = withChosen(files, Array.from(e.target.files ?? []), assistant);
              e.target.value = "";
              onProblem(next.problem);
              onChange(next.files);
            }}
          />
          <Button variant="link" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            Add a photo or file
          </Button>
        </>
      ) : null}
      {problem ? (
        <p role="alert" className="text-[13px] text-bad [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
