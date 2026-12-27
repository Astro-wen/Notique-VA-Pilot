import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { didNotGo, filesGoing, keepFilesLeft, readFilesLeft, stillLeft, untold } from "@/lib/client/filesLeft";
import { addToRequest, filesLeft, type FilesSent } from "@/lib/client/requestFiles";
import { Dropped, sendFileOnce, type Uploaded } from "@/lib/client/upload";

const kept = new Map<string, string>();
Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } } });
beforeEach(() => kept.clear());

const file = (name: string) => ({ name, size: 10, type: "" }) as File;
const up = (name: string): Uploaded => ({ path: `x/${name}`, name, size: 10, mime: "" });
const row = (name: string, path = `x/${name}`, uploaded_role = "agent") => ({ name, path, uploaded_role });
const TASK = { id: "t", project_id: "p" };

test("hu2-01: at every moment the device knows which files are not on the request yet", async () => {
  const [a, b] = [file("a.jpg"), file("b.jpg")];
  const sent: FilesSent = new Map();
  const seen: unknown[] = [];
  const keep = () => {
    keepFilesLeft("u", "t", filesLeft([a, b], sent));
    seen.push(readFilesLeft("u", "t")?.left);
  };
  keep();
  assert.deepEqual(await addToRequest(TASK, [a, b], sent, keep, { uploadFile: async (_, f) => up(f.name), rpc: async () => undefined }), []);
  const all = [{ name: "a.jpg" }, { name: "b.jpg" }];
  assert.deepEqual(seen, [all, all, [{ name: "a.jpg", path: "x/a.jpg" }, all[1]], [all[1]], [all[1]], [{ name: "b.jpg", path: "x/b.jpg" }], undefined]);
  // Everything arrived, so nothing is kept.
  assert.equal(kept.size, 0);
});

test("hu2-01: it is kept for one person and one request, for two weeks, and says nothing while the files are on their way", () => {
  const note = { left: [{ name: "a.jpg" }], here: [] };
  keepFilesLeft("u", "t", note);
  keepFilesLeft("u", "other", note);
  assert.deepEqual([readFilesLeft("u", "t")?.left, readFilesLeft("v", "t")], [note.left, null]);
  filesGoing("u", "t", true);
  assert.equal(readFilesLeft("u", "t"), null);
  filesGoing("u", "t", false);
  keepFilesLeft("u", "t", null);
  assert.deepEqual([readFilesLeft("u", "t"), readFilesLeft("u", "other")?.left], [null, note.left]);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 15 * 24 * 3600 * 1000 });
  assert.equal(readFilesLeft("u", "other"), null);
  mock.timers.reset();
  kept.set("notique.request.files", "{");
  assert.equal(readFilesLeft("u", "t"), null);
});

test("hu2-01: what stands on the request after all is not called missing", () => {
  const note = { left: [{ name: "image.jpg" }, { name: "image.jpg", path: "x/2" }], here: ["x/1"] };
  // Two photos from a phone have one name. The first arrived, the answer about the second was lost, the third never went.
  assert.deepEqual(stillLeft(note, [row("image.jpg", "x/1")]), ["image.jpg", "image.jpg"]);
  assert.deepEqual(stillLeft(note, [row("image.jpg", "x/1"), row("image.jpg", "x/2")]), ["image.jpg"]);
  // Added again by hand, under the same name or another one.
  assert.deepEqual(stillLeft(note, [row("image.jpg", "x/1"), row("image.jpg", "x/2"), row("IMG_4.jpg", "x/9")]), []);
  // One that arrived and was removed by the User is not missing, and a file of the assistant takes no place.
  assert.deepEqual(stillLeft(note, []), ["image.jpg", "image.jpg"]);
  assert.deepEqual(stillLeft({ left: [{ name: "a.jpg" }], here: [] }, [row("a.jpg", "x/a", "va")]), ["a.jpg"]);
  // Of two, one was added under another name: nobody can say which.
  const two = stillLeft({ left: [{ name: "a.jpg" }, { name: "b.jpg" }], here: [] }, [row("IMG_4.jpg", "x/9")]);
  assert.deepEqual([didNotGo(two), didNotGo(["a.jpg"]), didNotGo(["a.jpg", "b.jpg"])], ["1 file did not go through.", '"a.jpg" did not go through.', "2 files did not go through."]);
});

test("hu2-01: the row says it until the request was opened, and nothing of a file that is uploaded and may be there", () => {
  assert.deepEqual(untold("u", "t"), []);
  keepFilesLeft("u", "t", { left: [{ name: "a.jpg", path: "x/a" }, { name: "b.jpg" }], here: [] });
  assert.deepEqual([untold("u", "t"), untold("v", "t")], [["b.jpg"], []]);
  filesGoing("u", "t", true);
  assert.deepEqual(untold("u", "t"), []);
  filesGoing("u", "t", false);
  keepFilesLeft("u", "t", { left: [{ name: "b.jpg" }], here: [], told: true });
  assert.deepEqual(untold("u", "t"), []);
});

test("hu2-04: closed on the way, no other file is begun", async () => {
  const stop = new AbortController();
  const begun: string[] = [];
  const use = {
    uploadFile: async (_: string, f: File, signal?: AbortSignal) => {
      begun.push(f.name);
      stop.abort();
      assert.equal(signal?.aborted, true);
      throw new DOMException("Stopped", "AbortError");
    },
    rpc: async () => undefined,
  };
  await addToRequest(TASK, [file("a.jpg"), file("b.jpg")], new Map(), undefined, use, stop.signal);
  assert.deepEqual(begun, ["a.jpg"]);
});

test("hu2-04: an upload of which nothing moves is given up, a slow one is not, and closing ends it at once", async () => {
  const never = () => new Promise<Uploaded>(() => {});
  await assert.rejects(sendFileOnce("p", file("a.jpg"), undefined, { sendFile: never, stallMs: 20 }), Dropped);
  const slow = async (_: string, f: File, moved: (bytes: number) => void) => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      moved(i);
    }
    return up(f.name);
  };
  assert.equal((await sendFileOnce("p", file("a.jpg"), undefined, { sendFile: slow, stallMs: 60 })).path, "x/a.jpg");
  const stop = new AbortController();
  const going = sendFileOnce("p", file("a.jpg"), stop.signal, { sendFile: never, stallMs: 5000 });
  stop.abort();
  await assert.rejects(going, { name: "AbortError" });
  await assert.rejects(sendFileOnce("p", file("a.jpg"), stop.signal, { sendFile: never, stallMs: 5000 }), { name: "AbortError" });
});
