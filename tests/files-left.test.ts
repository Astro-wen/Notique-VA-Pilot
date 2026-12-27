import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { addedAgain, addedGoing, addedHere, addedLeft, didNotGo, filesGoing, keepAdded, keepFilesLeft, readFilesLeft, stillLeft, untold } from "@/lib/client/filesLeft";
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

test("hu3-01: a file added to an open request is known until it has arrived, beside what was left of the request itself", () => {
  const added = (name: string) => ({ user: "u", task: "t", name });
  const names = () => addedLeft("u", "t").map((a) => a.name);
  keepFilesLeft("u", "t", { left: [{ name: "old.jpg" }], here: [] });
  addedGoing("1", true);
  keepAdded("1", added("a.jpg"));
  // On its way nothing is missing, and after a reload it is.
  assert.deepEqual([names(), untold("u", "t")], [[], ["old.jpg"]]);
  addedGoing("1", false);
  assert.deepEqual([names(), untold("u", "t")], [["a.jpg"], ["old.jpg", "a.jpg"]]);
  assert.deepEqual([untold("v", "t"), untold("u", "other")], [[], []]);
  // Uploaded, with the answer lost: only the request itself can say.
  keepAdded("1", { ...added("a.jpg"), path: "x/a" });
  assert.deepEqual([names(), untold("u", "t")], [["a.jpg"], ["old.jpg"]]);
  // The request said so, so its row is quiet.
  keepAdded("1", { ...added("a.jpg"), told: true });
  assert.deepEqual([names(), untold("u", "t")], [["a.jpg"], ["old.jpg"]]);
  assert.deepEqual(readFilesLeft("u", "t")?.left, [{ name: "old.jpg" }]);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 15 * 24 * 3600 * 1000 });
  assert.deepEqual(names(), []);
  mock.timers.reset();
  kept.set("notique.request.added", "{");
  assert.deepEqual(names(), []);
});

test("hu3-01: what arrives takes the place of what did not, and of nothing the User has not read about", () => {
  const added = (name: string, told = false) => ({ user: "u", task: "t", name, told });
  const names = () => addedLeft("u", "t").map((a) => a.name);
  keepAdded("1", added("a.jpg", true));
  keepAdded("2", added("b.jpg", true));
  keepAdded("9", { user: "u", task: "other", name: "a.jpg", told: true });
  // Chosen again after a reload it has another id.
  addedHere("u", "t", "3", "a.jpg");
  assert.deepEqual(names(), ["b.jpg"]);
  // Under another name.
  keepAdded("4", added("c.jpg"));
  addedHere("u", "t", "5", "IMG_4.jpg");
  assert.deepEqual(names(), ["c.jpg"]);
  // One still on its way is not touched by the one before it.
  addedGoing("6", true);
  keepAdded("6", added("d.jpg", true));
  addedHere("u", "t", "4", "c.jpg");
  addedGoing("6", false);
  assert.deepEqual([names(), addedLeft("u", "other").length], [["d.jpg"], 1]);
});

test("hu3-01: chosen again while the first is still on its way, it is not missing when that one gives up", () => {
  const added = (name: string, mark: string) => ({ user: "u", task: "t", name, mark });
  const names = () => addedLeft("u", "t").map((a) => a.name);
  for (const [id, mark] of [["1", "a 10 1"], ["2", "a 20 2"]]) {
    addedGoing(id, true);
    keepAdded(id, added("image.jpg", mark));
  }
  addedHere("u", "t", "3", "image.jpg", "a 10 1");
  assert.deepEqual([addedAgain("1"), addedAgain("2")], [true, false]);
  addedGoing("1", false);
  addedGoing("2", false);
  // The other photo of that name is another photo.
  assert.deepEqual(addedLeft("u", "t").map((a) => a.id), ["2"]);
  // On another request it is another one too.
  addedHere("u", "other", "4", "image.jpg", "a 20 2");
  assert.deepEqual(names(), ["image.jpg"]);
  // Chosen once more under that id, it counts anew.
  addedGoing("1", true);
  assert.equal(addedAgain("1"), false);
  addedGoing("1", false);
});

test("hu3-01: of two that are missing, one that arrives under another name takes the place of one", () => {
  keepAdded("1", { user: "u", task: "t", name: "a.jpg", told: true });
  keepAdded("2", { user: "u", task: "t", name: "b.jpg", told: true });
  addedHere("u", "t", "3", "IMG_1.jpg", "IMG_1.jpg 3 1");
  // Nobody can say which.
  assert.equal(didNotGo(addedLeft("u", "t").map((a) => a.name)), "1 file did not go through.");
  addedHere("u", "t", "4", "b.jpg", "b.jpg 3 1");
  assert.deepEqual(addedLeft("u", "t"), []);
});
