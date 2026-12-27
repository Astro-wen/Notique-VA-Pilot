import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { SEND_MS } from "@/lib/client/api";
import { didNotGo } from "@/lib/client/filesLeft";
import { dropNotSent, keepNotSent, marksOf, notArrived, onItsWay, takeOver, withoutArrived, type NotSent } from "@/lib/client/notSent";

const kept = new Map<string, string>();
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } }),
});
beforeEach(() => {
  kept.clear();
  mock.timers.reset();
});

const mark = (over: Partial<NotSent> = {}): Omit<NotSent, "at"> => ({ id: "m", user: "u", kind: "audio", pid: "p", client: "Irma Stone", left: [{ name: "meeting.m4a", size: 9 }], ...over });
/** The server has these uploads. "down": it does not answer. */
const server = (here: { paths?: string[]; task?: boolean } | "down" = {}, others: string[] = []) => {
  const asked: unknown[] = [];
  return {
    asked,
    elsewhere: async () => others,
    rpc: async (args: { paths: string[]; task?: string }) => {
      asked.push(args);
      if (here === "down") throw new Error("offline");
      return { paths: args.paths.filter((p) => here.paths?.includes(p)), task: !!args.task && !!here.task };
    },
  };
};
const names = (found: NotSent[]) => found.map((m) => m.left.map((l) => l.name));

test("hu3-02: a recording cut off on its way is told, to its own User only, without asking the server", async () => {
  keepNotSent(mark());
  const use = server("down");
  assert.deepEqual(names(await notArrived("u", use)), [["meeting.m4a"]]);
  assert.deepEqual(await notArrived("v", use), []);
  assert.equal(use.asked.length, 0);
  dropNotSent("m");
  assert.deepEqual([await notArrived("u", use), kept.size], [[], 0]);
});

test("hu3-02: one that reached the server just before the page went is not told, and its mark goes", async () => {
  keepNotSent(mark({ left: [{ name: "meeting.m4a", size: 9, path: "u/p/1" }], asked: Date.now() - 2 * SEND_MS }));
  assert.deepEqual(await notArrived("u", server({ paths: ["u/p/1"] })), []);
  assert.equal(kept.size, 0);
});

test("hu3-02: while nobody can say, nothing is told and nothing is forgotten", async () => {
  const left = [{ name: "meeting.m4a", size: 9, path: "u/p/1" }];
  // The last call may still be at work.
  keepNotSent(mark({ left, asked: Date.now() }));
  assert.deepEqual(await notArrived("u", server()), []);
  // No connection.
  keepNotSent(mark({ left, asked: Date.now() - 2 * SEND_MS }));
  assert.deepEqual(await notArrived("u", server("down")), []);
  // Still sending on another page of the same phone.
  assert.deepEqual(await notArrived("u", server({}, ["m"])), []);
  assert.equal(marksOf("u").length, 1);
  // Later the server says no.
  assert.deepEqual(names(await notArrived("u", server())), [["meeting.m4a"]]);
});

test("hu3-02: nothing is told while it is on its way from this page, and it is once that ended", async () => {
  const end = onItsWay("m");
  keepNotSent(mark());
  assert.deepEqual(await notArrived("u", server()), []);
  let heard = 0;
  window.addEventListener("notique:not-sent", () => (heard += 1));
  end();
  // The page looks again once the browser let go of it.
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(heard, 1);
  assert.equal((await notArrived("u", server())).length, 1);
});

test("hu3-02: sent again while the server is asked, the old answer says nothing", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  keepNotSent(mark({ left: [{ name: "a.m4a", path: "u/p/1" }], asked: Date.now() - 2 * SEND_MS }));
  const use = server();
  const rpc = async (args: { paths: string[] }) => {
    mock.timers.tick(5);
    keepNotSent(mark({ left: [{ name: "b.m4a" }] }));
    return use.rpc(args);
  };
  assert.deepEqual(await notArrived("u", { ...use, rpc }), []);
  assert.equal(marksOf("u")[0].left[0].name, "b.m4a");
});

test("hu3-02: files of a client arrive one by one, a conversation as a whole", async () => {
  const left = [{ name: "1.jpg", path: "u/p/1" }, { name: "2.jpg", path: "u/p/2" }, { name: "3.jpg" }];
  const asked = Date.now() - 2 * SEND_MS;
  keepNotSent(mark({ id: "files", kind: "files", left, asked }));
  keepNotSent(mark({ id: "texts", kind: "texts", left, asked }));
  const use = server({ paths: ["u/p/1"] });
  assert.deepEqual(names(await notArrived("u", use)), [["2.jpg", "3.jpg"]]);
  assert.deepEqual(marksOf("u").map((m) => [m.id, m.left.length]), [["files", 2]]);
});

test("R39: of two photos added under Files the one that arrived leaves the line, and the page that goes away tells the other", async () => {
  const line = mark({ id: "f", kind: "files", client: "" });
  const over = onItsWay("f");
  keepNotSent({ ...line, left: [{ name: "1.jpg", size: 1, path: "u/p/1" }, { name: "2.jpg", size: 2 }], asked: Date.now() });
  // The first is there. AddFile says so with this.
  takeOver(mark({ id: "", kind: "files", client: "", left: [{ name: "1.jpg", size: 1 }] }));
  assert.deepEqual([marksOf("u")[0].left, await notArrived("u", server())], [[{ name: "2.jpg", size: 2 }], []]);
  over();
  assert.deepEqual(names(await notArrived("u", server("down"))), [["2.jpg"]]);
});

test("hu3-02: of two photos the first arrived and the second never left, which is certain at once", async () => {
  keepNotSent(mark({ kind: "files", left: [{ name: "b.jpg" }], asked: Date.now() }));
  assert.deepEqual(names(await notArrived("u", server("down"))), [["b.jpg"]]);
});

test("hu3-02: once the request for several clients is there, the request itself says what is missing", async () => {
  keepNotSent(mark({ pid: "none", client: "", left: [{ name: "drive.m4a", path: "u/o/1" }], asked: Date.now() - 2 * SEND_MS, task: "t" }));
  assert.equal((await notArrived("u", server())).length, 1);
  assert.deepEqual(await notArrived("u", server({ task: true })), []);
  assert.equal(kept.size, 0);
});

test("hu3-02: added again, the new try stands for the old one, and stopped by hand the old one is back", () => {
  keepNotSent(mark());
  const again = mark({ id: "n", left: [{ name: "New Recording 4.m4a", size: 12 }] });
  const took = takeOver(again, "m");
  assert.equal(marksOf("u").length, 0);
  took.forEach(keepNotSent);
  assert.deepEqual(marksOf("u").map((m) => m.id), ["m"]);
  // Without "Add again" it has to be the same file for the same client.
  assert.equal(takeOver(again).length, 0);
  assert.equal(takeOver(mark({ id: "n", pid: "q", client: "Edith Marlow" })).length, 0);
  assert.equal(takeOver(mark({ id: "n", user: "v" }), "m").length, 0);
  assert.equal(takeOver(mark({ id: "n" })).length, 1);
  // Its client was not made yet when the page went away.
  keepNotSent(mark({ pid: "", client: "irma stone " }));
  assert.equal(takeOver(mark({ id: "n" })).length, 1);
  assert.equal(kept.size, 0);
});

test("beside-2: the same file sent as another kind for the same client ends the line, another file or client does not", () => {
  keepNotSent(mark());
  const files = (over: Partial<NotSent> = {}) => takeOver(mark({ id: "", kind: "files", client: "", ...over })).length;
  assert.deepEqual([files({ pid: "q" }), files({ left: [{ name: "meeting.m4a", size: 10 }] }), files({ left: [{ name: "a.jpg", size: 9 }] })], [0, 0, 0]);
  assert.deepEqual([files(), kept.size], [1, 0]);
});

test("hu3-02: of three photos one added again leaves two", async () => {
  const left = ["1.jpg", "2.jpg", "3.jpg"].map((name) => ({ name, size: 5 }));
  keepNotSent(mark({ kind: "files", left }));
  takeOver(mark({ id: "n", kind: "files", left: [left[1]] }), "m");
  assert.deepEqual(names(await notArrived("u", server())), [["1.jpg", "3.jpg"]]);
  // Under another name nobody can say which of them it was.
  takeOver(mark({ id: "n", kind: "files", left: [{ name: "IMG_7.jpg", size: 6 }] }), "m");
  assert.deepEqual(names(await notArrived("u", server())), [[""]]);
});

for (const again of ["m", undefined])
  test(`hu3-02: added again${again ? "" : " with the plain button"} and stopped by hand, what arrived is not told, and counts once`, () => {
    const f = (name: string) => ({ name, size: 5 });
    keepNotSent(mark({ kind: "files", left: [f("1.jpg"), f("2.jpg"), f("3.jpg")] }));
    const now = (...files: string[]) => mark({ id: "n", kind: "files", left: files.map(f) });
    let took = withoutArrived(takeOver(now("1.jpg", "2.jpg"), again), now("1.jpg"), again);
    took.forEach(keepNotSent);
    assert.deepEqual(names(marksOf("u")), [["2.jpg", "3.jpg"]]);
    // Sent once more in the same window.
    took = takeOver(now("2.jpg"), again);
    assert.deepEqual(names(marksOf("u")), [["3.jpg"]]);
    assert.deepEqual(names(withoutArrived(took, now("2.jpg"), again)), [["3.jpg"]]);
    // All of them there: nothing comes back.
    assert.deepEqual(withoutArrived(withoutArrived(took, now("3.jpg"), again), now("2.jpg"), again), []);
  });

test("hu3-02: it is kept for two weeks, and a broken store is nothing", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  keepNotSent(mark());
  mock.timers.tick(15 * 24 * 3600 * 1000);
  assert.deepEqual(await notArrived("u", server()), []);
  kept.set("notique.add.files", "{");
  assert.deepEqual(await notArrived("u", server()), []);
});

test("hu3-02: the line names the client only where the page does not", () => {
  assert.deepEqual(
    [didNotGo(["meeting.m4a"], "Irma Stone"), didNotGo(["meeting.m4a"]), didNotGo(["a", "b"], "Irma Stone"), didNotGo([""], "")],
    ['"meeting.m4a" for Irma Stone did not go through.', '"meeting.m4a" did not go through.', "2 files for Irma Stone did not go through.", "1 file did not go through."],
  );
});
