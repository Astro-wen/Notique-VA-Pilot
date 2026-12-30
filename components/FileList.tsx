"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Copy, Download, ExternalLink, FileText, Link2, Share, Trash2, Upload } from "lucide-react";
import { ApiError, SEND_MS, openFile, rpc } from "@/lib/client/api";
import { asksToLeave } from "@/lib/client/asksToLeave";
import { addedAgain, addedGoing, addedHere, didNotGo, keepAdded } from "@/lib/client/filesLeft";
import { shareOf } from "@/lib/client/finished";
import { dateTime, fileSize, inSentence } from "@/lib/client/format";
import { useKeepOpen } from "@/lib/client/keepOpen";
import { dropNotSent, keepNotSent, onItsWay, takeOver } from "@/lib/client/notSent";
import { fileMark } from "@/lib/client/requestFiles";
import { Dropped, sendFileOnce } from "@/lib/client/upload";
import { firstName, tooBigFor } from "@/lib/client/who";
import type { FileRow } from "@/lib/types";
import { UndoLine } from "./UndoLine";
import { Badge, Button, Field, Fold, IconButton, Input, Modal, composing, cx, useToast } from "./ui";
import { CHANGED_AFTER, ChangedAfter } from "./ChangedAfter";
import { useSession } from "./Session";
import { useHeld } from "./va/live";

/** The time zone for dates in a list: the one handed in, or the signed in user's own. */
export function useZone(tz?: string | null): string | undefined {
  const { me } = useSession();
  return tz ?? (me?.profile.role === "agent" ? me.profile.timezone : undefined);
}

/** The name as a person would say it. Text the assistant saved in the app carries a ".txt" nobody typed. */
export function fileTitle(file: FileRow): string {
  return file.kind === "deliverable" && /-deliverable\.txt$/.test(file.path ?? "") ? file.name.replace(/\.txt$/i, "") : file.name;
}

/** What `useHeld` keeps a waiting removal under. A ticket sends these ahead of a delivery with commitHeld("file:"). */
const heldKey = (id: string) => `file:${id}`;

/**
 * `plain` leaves the box out, for a row that is inside a card already. `listed` is a row of a list in a card. `unnamed`
 * leaves out who added it. `onUsed` runs once the User has it: the file or the link was opened or saved.
 */
export function FileItem({ file, canDelete, onDeleted, tz, plain, listed, unnamed, onUsed }: { file: FileRow; canDelete?: boolean; onDeleted?: () => void; tz?: string | null; plain?: boolean; listed?: boolean; unnamed?: boolean; onUsed?: () => void }) {
  const toast = useToast();
  const zone = useZone(tz);
  const name = fileTitle(file);
  // The removal waits outside this list, so leaving the tab neither hurries it nor loses it.
  const { hidden, hold, clock, undo, waiting } = useHeld();
  const key = heldKey(file.id);
  const gone = hidden.includes(key);
  const [back, setBack] = useState(false);
  // A short text is read here, not in a bare page of the browser.
  const [reading, setReading] = useState(false);
  const deleted = useRef(onDeleted);
  useEffect(() => {
    deleted.current = onDeleted;
  });
  async function open(download: boolean) {
    try {
      if (file.url) window.open(file.url, "_blank", "noopener");
      else await openFile(file.id, download);
      onUsed?.();
    } catch (err) {
      toast((err as Error).message, { tone: "error" });
    }
  }
  function read() {
    setReading(true);
    onUsed?.();
  }
  function remove() {
    setBack(true);
    hold(key, async (how) => {
      try {
        await rpc("deleteFile", { file_id: file.id }, how);
      } catch (err) {
        // The row may be on no screen by now, so this is said where it is always seen.
        toast(`"${name}" was not removed. ${(err as Error).message}`, { tone: "error" });
        throw err;
      }
      deleted.current?.();
    });
  }
  const big = (file.size ?? 0) >= 1024 * 1024;
  const box = plain ? "" : listed ? "px-4" : "rounded-lg border border-line bg-white px-3";
  const by = unnamed ? undefined : file.uploaded_by_name?.split(" ")[0];
  return (
    <>
      <Fold open={!gone} enter={back}>
        <div className={cx("flex items-center gap-3", box, !plain && (listed ? "py-2.5" : "py-2"))}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-page text-ink-3">{file.url ? <Link2 className="h-4 w-4" /> : <FileText className="h-4 w-4" />}</div>
          <button type="button" className="btn row-press group -mx-2 -my-1 min-w-0 flex-1 rounded-md px-2 py-1 text-left" onClick={() => (isShortText(file) ? read() : open(false))}>
            <div className="line-clamp-2 pointer-coarse:line-clamp-4 text-read font-medium text-ink [overflow-wrap:anywhere] group-hover:text-accent">{name}</div>
            <div className="text-note-sm-up2 tabular-nums text-ink-3">{[by, by ? inSentence(dateTime(file.created_at, zone)) : dateTime(file.created_at, zone), big ? fileSize(file.size) : ""].filter(Boolean).join(", ")}</div>
            {file.note ? <div className="line-clamp-2 text-read-xs-up2 text-ink-2">{file.note}</div> : null}
            {file.changed ? <div className="text-read-xs-up2 text-warn">{CHANGED_AFTER}</div> : null}
          </button>
          {file.kind === "deliverable" && file.status === "draft" ? <Badge tone="warn">Not sent yet</Badge> : null}
          {file.url ? (
            <IconButton label="Open link" onClick={() => open(false)}>
              <ExternalLink className="h-4 w-4" />
            </IconButton>
          ) : (
            <IconButton label="Download" onClick={() => open(true)}>
              <Download className="h-4 w-4" />
            </IconButton>
          )}
          {canDelete ? (
            <IconButton label="Remove" onClick={remove}>
              <Trash2 className="h-4 w-4" />
            </IconButton>
          ) : null}
        </div>
      </Fold>
      <Fold open={gone && waiting(key)} enter>
        <UndoLine clock={clock(key)} className={cx("flex items-start gap-2 text-read-sm text-ink-2", box, plain ? "py-1" : "py-3")} role="status">
          <Check className="mt-(--type-read-drop) h-4 w-4 shrink-0 text-ok" aria-hidden />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Removed {name}.</span>
          <Button variant="link" size="sm" className="shrink-0" onClick={() => { setBack(true); undo(key); }}>
            Undo
          </Button>
        </UndoLine>
      </Fold>
      <Modal open={reading} onClose={() => setReading(false)} title={<span className="block pr-3 [overflow-wrap:anywhere]">{name}</span>} wide>
        {file.changed_after?.length ? <div className="mb-3"><ChangedAfter changes={file.changed_after} /></div> : null}
        <TextPreview
          file={file}
          whole
          instead={
            <Button icon={<Download className="h-4 w-4" />} onClick={() => open(true)}>
              Download
            </Button>
          }
        />
      </Modal>
    </>
  );
}

/** How many files go up in one choice. */
const MOST = 10;

/** Upload a file or attach a link. */
export function AddFile({ projectId, taskId, kind, onAdded, allowLink, label, title, quiet }: { projectId: string; taskId?: string; kind: "project" | "attachment" | "deliverable"; onAdded: () => void; allowLink?: boolean; label?: string; /** The heading the buttons stand beside. A message then gets a line of its own under both. */ title?: React.ReactNode; /** A line of text to press, for an action few need. */ quiet?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const { me } = useSession();
  const [busy, setBusy] = useState<"file" | "link" | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  // What went wrong shows beside the button that was pressed.
  const [fileError, setFileError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  // Chosen again after a lost answer, a file is still the same one.
  const tried = useRef(new Map<string, string>());
  const idOf = (what: string) => {
    const id = tried.current.get(what) ?? crypto.randomUUID();
    tried.current.set(what, id);
    return id;
  };

  useKeepOpen(busy === "file");
  // Files that did not go, while that stands under the button. What was kept about them goes a moment later: a page that is on its way out must not take it along.
  const seen = useRef<string[]>([]);
  const seenOfClient = useRef<(() => void) | null>(null);
  function forget() {
    seenOfClient.current?.();
    seenOfClient.current = null;
    for (const id of seen.current.splice(0)) {
      keepAdded(id, null);
      addedGoing(id, false);
    }
  }

  async function upload(list: FileList | null) {
    if (!list || list.length === 0) return;
    forget();
    setFileError(null);
    setBusy("file");
    const chosen = Array.from(list).slice(0, MOST);
    // What the User adds to a request is kept on the device until it is there. The page can go away meanwhile.
    const kept = taskId && me?.profile.role === "agent" ? { user: me.profile.id, task: taskId } : null;
    const ids = chosen.map((f) => idOf(fileMark(f)));
    if (kept)
      chosen.forEach((f, i) => {
        keepAdded(ids[i], { ...kept, name: f.name, mark: fileMark(f) });
        addedGoing(ids[i], true);
      });
    let at: File | null = null;
    let up: Awaited<ReturnType<typeof sendFileOnce>> | null = null;
    let added = 0;
    // A file of a client is no part of a request, so home and the page of the client say it, as they do for Add conversation.
    const line = !taskId && me?.profile.role === "agent" ? { id: crypto.randomUUID(), user: me.profile.id, kind: "files" as const, pid: projectId, client: "" } : null;
    const over = line ? onItsWay(line.id) : null;
    const keepLine = (path?: string) => {
      if (line) keepNotSent({ ...line, left: chosen.slice(added).map((f, i) => ({ name: f.name, size: f.size, ...(path && !i ? { path } : {}) })), ...(path ? { asked: Date.now() } : {}) });
    };
    try {
      for (const file of chosen) {
        keepLine();
        at = file;
        up = null;
        const id = ids[added];
        up = await sendFileOnce(projectId, file);
        if (kept && !addedAgain(id)) keepAdded(id, { ...kept, name: file.name, mark: fileMark(file), path: up.path });
        keepLine(up.path);
        await rpc("addFile", { id, project_id: projectId, task_id: taskId, kind, name: up.name, path: up.path, size: up.size, mime: up.mime }, { limitMs: SEND_MS });
        tried.current.delete(fileMark(file));
        if (kept) {
          addedGoing(id, false);
          addedHere(kept.user, kept.task, id, file.name, fileMark(file));
        }
        // It is with the client now, so an earlier try in Add conversation is not told as missing any more.
        if (!taskId) takeOver({ id: "", user: me?.profile.id ?? "", kind: "files", pid: projectId, client: "", left: [{ name: file.name, size: file.size }] });
        added += 1;
      }
      if (line) dropNotSent(line.id);
      over?.();
      if (list.length > MOST) setFileError(`Up to ${MOST} at a time. Add the rest now.`);
      onAdded();
    } catch (err) {
      const status = (err as { status?: number }).status;
      // The user reads who can help, not how to convert a recording.
      const why = me?.profile.role === "agent" && status === 413 && at ? tooBigFor(firstName(me.assistant), at.name) : err instanceof Dropped ? "The upload did not finish. Check your connection and try again." : (err as Error).message;
      setFileError(why);
      if (root.current && !root.current.closest("[inert]")) {
        if (kept) seen.current = ids.slice(added);
        if (line)
          seenOfClient.current = () => {
            dropNotSent(line.id);
            over?.();
          };
        if (kept || line) window.setTimeout(forget, 2000);
      } else {
        over?.();
        // The request was closed, or another page is there, so nobody reads it under the button.
        for (const id of ids) addedGoing(id, false);
        // One that was chosen again since and has arrived is not missing.
        const missing = chosen.filter((_, i) => i >= added && !addedAgain(ids[i]));
        // Uploaded, and only the answer that it is there was lost. What the VA adds is sent to nobody yet.
        const maybe = up && status === 0 && missing[0] === at ? `We could not tell if "${missing.shift()!.name}" was ${me?.profile.role === "agent" ? "sent" : "added"}.` : "";
        const said = [maybe, missing.length ? didNotGo(missing.map((f) => f.name)) : ""].filter(Boolean).join(" ");
        if (said) toast(status === 413 ? why : said, { tone: "error" });
        onAdded();
        return;
      }
      // The ones before it went in, and with a lost answer maybe this one too.
      if (added || status === 409 || status === 0) onAdded();
    } finally {
      setBusy(null);
      if (ref.current) ref.current.value = "";
    }
  }

  async function addLink() {
    if (busy) return;
    const clean = url.trim();
    // People paste "docs.google.com/..." without the scheme. Add it rather than refuse.
    const withScheme = /^https?:\/\//i.test(clean) ? clean : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(clean) ? `https://${clean}` : null;
    if (!withScheme) return setLinkError(clean ? "That does not look like a link. Paste the whole address." : "Paste the link first.");
    setLinkError(null);
    setBusy("link");
    const link = { name: name.trim() || withScheme.replace(/^https?:\/\//, "").slice(0, 60), url: withScheme };
    try {
      await rpc("addFile", { id: idOf(`${link.name} ${link.url}`), project_id: projectId, task_id: taskId, kind, ...link });
      tried.current.delete(`${link.name} ${link.url}`);
      setLinkOpen(false);
      onAdded();
    } catch (err) {
      setLinkError((err as Error).message);
      if ([0, 409].includes((err as { status?: number }).status ?? -1)) onAdded();
    } finally {
      setBusy(null);
    }
  }

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || composing(e)) return;
    e.preventDefault();
    void addLink();
  };

  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant={quiet ? "link" : undefined} className={quiet ? "!min-h-7 !px-1 !font-normal pointer-coarse:!min-h-11" : undefined} icon={quiet ? undefined : <Upload className="h-3.5 w-3.5" />} busy={busy === "file"} onClick={() => ref.current?.click()}>
        {label ?? "Add file"}
      </Button>
      {allowLink ? (
        <Button
          size="sm"
          icon={<Link2 className="h-3.5 w-3.5" />}
          onClick={() => {
            setUrl("");
            setName("");
            setLinkError(null);
            setLinkOpen(true);
          }}
        >
          Add link
        </Button>
      ) : null}
    </div>
  );

  return (
    <div ref={root}>
      <input ref={ref} type="file" hidden multiple onChange={(e) => upload(e.target.files)} />
      {title ? (
        <div className="flex items-center justify-between gap-3">
          {title}
          {buttons}
        </div>
      ) : (
        buttons
      )}
      {fileError ? (
        // As wide as the buttons above, so a long message never pushes the heading beside it onto two lines.
        <p role="alert" className="mt-1.5 w-0 min-w-full text-read-sm text-bad [overflow-wrap:anywhere]">
          {fileError}
        </p>
      ) : null}
      <Modal
        open={linkOpen}
        onClose={() => busy !== "link" && setLinkOpen(false)}
        losing={busy === "link" ? false : asksToLeave({ words: !!url.trim() || !!name.trim() })}
        title="Add link"
        footer={
          <>
            <Button onClick={() => setLinkOpen(false)}>Cancel</Button>
            <Button variant="primary" busy={busy === "link"} onClick={addLink}>
              Add link
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Link" error={linkError}>
            <Input type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="docs.google.com/..." value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={onEnter} />
          </Field>
          <Field label="Name (optional)">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

/** True for a short text file that reads better on screen than as a download. */
export function isShortText(file: FileRow): boolean {
  if (file.url || !file.path) return false;
  // A table with commas is a file for a spreadsheet, not words to read.
  if (/\bcsv\b/i.test(file.mime ?? "") || /\.csv$/i.test(file.name)) return false;
  const text = (file.mime ?? "").startsWith("text/") || /\.(txt|md)$/i.test(file.name);
  return text && (file.size ?? 0) <= 100 * 1024;
}

/**
 * Splits a text into running prose and the runs of lines that were set in columns with spaces.
 * Columns only line up in fixed width letters, so those runs are shown that way and scroll sideways on a phone.
 */
function textParts(text: string): { cols: boolean; text: string }[] {
  const groups: { cols: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const cols = /\S {3,}\S/.test(line) || /^ {3,}\S/.test(line);
    const last = groups[groups.length - 1];
    if (last && last.cols === cols) last.lines.push(line);
    else groups.push({ cols, lines: [line] });
  }
  const merged: { cols: boolean; lines: string[] }[] = [];
  for (const g of groups) {
    // One such line alone is not a table.
    const cols = g.cols && g.lines.length > 1;
    const last = merged[merged.length - 1];
    if (last && !last.cols && !cols) last.lines.push(...g.lines);
    else merged.push({ cols, lines: [...g.lines] });
  }
  return merged.map((g, i) => ({ cols: g.cols, text: g.lines.join("\n") + (!g.cols && i < merged.length - 1 ? "\n" : "") }));
}

/** Lines set in columns, wider than a phone. The right edge fades while there is more to the right. */
function Columns({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const look = () => setMore(node.scrollWidth - node.clientWidth - node.scrollLeft > 1);
    look();
    const sizes = new ResizeObserver(look);
    sizes.observe(node);
    node.addEventListener("scroll", look, { passive: true });
    return () => {
      sizes.disconnect();
      node.removeEventListener("scroll", look);
    };
  }, [text]);
  return (
    <div ref={box} className="overflow-x-auto whitespace-pre font-mono text-note tabular-nums" style={more ? { maskImage: "linear-gradient(to left, transparent, black 4rem)" } : undefined}>
      {text}
    </div>
  );
}

/** How high a long text stands before it is opened, in pixels: max-h-72 below. One that needs less than twice as much is shown whole. */
const SHORT = 288;

/**
 * Shows a delivered text in place. With `sendTo` the phone's own share sheet opens with the text in it, and
 * the person picks how it goes out. Copying is there for every browser. `onUsed` runs after either. `instead` stands
 * in its place when the text cannot be loaded. `whole` shows a long text without a tap.
 */
export function TextPreview({ file, sendTo, onUsed, instead = null, whole }: { file: FileRow; sendTo?: string; onUsed?: () => void; instead?: React.ReactNode; whole?: boolean }) {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  // A long text opens on demand, so the page around it keeps one scroll.
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    let timer = 0;
    // Cut on the way, it is asked for again for a minute. What the server refuses is not.
    const load = (tries: number) =>
      rpc<{ url: string }>("fileUrl", { file_id: file.id })
        .then(({ url }) => fetch(url))
        .then((r) => (r.ok ? r.text() : Promise.reject(new ApiError(r.statusText, r.status))))
        .then((t) => {
          if (!live) return;
          setText(t);
          setFailed(false);
        })
        .catch((err: { status?: number }) => {
          if (!live) return;
          setFailed(true);
          if (!err.status && tries < 12) timer = window.setTimeout(() => void load(tries + 1), 5000);
        });
    void load(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [file.id]);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    // The room under the text holds no line.
    const { paddingBottom } = window.getComputedStyle(node);
    setLong(!whole && node.scrollHeight - parseFloat(paddingBottom) > 2 * SHORT);
  }, [text, whole]);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);
  const canShare = !!sendTo && typeof navigator !== "undefined" && typeof navigator.share === "function";
  async function share() {
    if (text === null) return;
    try {
      await navigator.share(shareOf(text));
      onUsed?.();
    } catch (err) {
      // Closing the sheet is an answer too.
      if ((err as Error).name !== "AbortError") toast("That did not open. Copy the text instead.", { tone: "error" });
    }
  }
  function done() {
    setCopied(true);
    onUsed?.();
  }
  async function copy() {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      done();
      return;
    } catch {
      /* Some browsers only allow the older copy command. */
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    if (ok) return done();
    // Last resort: show and select the text on screen so the phone's own Copy menu works.
    setAll(true);
    const node = box.current;
    if (node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    toast("The text is selected. Use Copy from your phone's menu.");
    onUsed?.();
  }
  if (failed) return instead;
  return (
    <div className="rounded-lg border border-line bg-white">
      <div ref={box} className={cx("select-text overflow-hidden whitespace-pre-wrap px-3 py-2.5 text-read leading-relaxed text-ink [overflow-wrap:anywhere]", long && !all && "max-h-72")} style={long && !all ? { maskImage: "linear-gradient(to top, transparent, black 4rem)" } : undefined}>
        {text === null ? (
          <span className="text-ink-3">Loading</span>
        ) : (
          textParts(text).map((part, i) =>
            part.cols ? (
              <Columns key={i} text={part.text} />
            ) : (
              part.text
            ),
          )
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-2 py-1.5">
        {long ? (
          <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Show less" : "Show all"}
          </Button>
        ) : (
          <span />
        )}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button size="sm" variant={copied || canShare ? "outline" : "primary"} className="min-w-28" icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} disabled={text === null} onClick={copy}>
            {copied ? "Copied" : "Copy text"}
          </Button>
          {canShare ? (
            <Button size="sm" variant="primary" icon={<Share className="h-3.5 w-3.5" />} disabled={text === null} onClick={share}>
              Send to {sendTo}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
