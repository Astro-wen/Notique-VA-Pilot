import assert from "node:assert/strict";
import { test } from "node:test";
import { lastOpened, markOf, onePerRequest, placeOf } from "@/lib/server/news";
import { FINISHED_SHOWN, cutFinished, joinTickets } from "@/lib/tickets";
import type { TaskStatus } from "@/lib/types";

const NOW = new Date("2026-12-24T18:00:00Z");
const at = (hours: number) => new Date(NOW.getTime() - hours * 3600000).toISOString();
const ms = (hours: number) => Date.parse(at(hours));

test("a place is opened by the viewer or by any VA, and an admin's look clears it only for the admin", () => {
  const row = (actor_id: string, role: string, hours: number, object_id = "t") => ({ object_type: "task", object_id, actor_id, at: at(hours), detail: { role } });
  const rows = [row("lena", "admin", 1), row("rosa", "va", 5), row("patrick", "va", 9), row("lena", "admin", 2, "u")];
  assert.deepEqual([...lastOpened(rows, { id: "patrick", role: "va" })], [["task:t", ms(5)]]);
  assert.deepEqual([...lastOpened(rows, { id: "lena", role: "admin" })], [["task:t", ms(1)], ["task:u", ms(2)]]);
});

test("a request is new until it is opened, and changed when something came after that", () => {
  const mark = (status: string, opened: number | undefined, changed: string | null = null, drafted = false, requested_via: string | null = "in_app") => markOf({ id: "t", status, requested_via }, opened, drafted, changed, NOW);
  assert.equal(mark("received", undefined), "New");
  // One word is enough: what changed before the first look is read with it.
  assert.equal(mark("received", undefined, at(1)), "New");
  assert.equal(mark("received", ms(2)), null);
  // Opened before openings were kept: its draft says so. Or written down by the VA.
  assert.deepEqual([mark("received", undefined, null, true), mark("received", undefined, null, false, "text"), mark("received", undefined, null, false, null)], [null, null, "New"]);
  assert.deepEqual([mark("in_progress", ms(2), at(3)), mark("in_progress", ms(2), at(1)), mark("waiting", ms(2), at(1))], [null, "Changed", "Changed"]);
  // Nobody knows when it was opened: only a change of the last two weeks is news.
  assert.deepEqual([mark("in_progress", undefined, at(24)), mark("in_progress", undefined, at(24 * 15))], ["Changed", null]);
});

test("each thing is cleared where it is seen", () => {
  assert.deepEqual((["answer", "not_true", "cancelled", "file"] as const).map((kind) => placeOf({ kind, id: "x", project_id: "p" })), ["note:x", "note:x", "task:x", "files:p"]);
  // H31: a file on a request is seen on its ticket.
  assert.equal(placeOf({ kind: "file", id: "x", project_id: "p", task_id: "t" }), "task:t");
});

test("a ticket finished between two reads is listed once, as finished, and the one finished first gives way", () => {
  const ticket = (id: string, status: TaskStatus, created: number, delivered: number | null = null) => ({ id, status, created_at: at(created), delivered_at: delivered === null ? null : at(delivered) });
  const joined = joinTickets([ticket("a", "in_progress", 9), ticket("b", "received", 1)], [ticket("a", "delivered", 9, 0), ticket("c", "cancelled", 5)]);
  assert.deepEqual(joined.map((t) => [t.id, t.status]), [["b", "received"], ["c", "cancelled"], ["a", "delivered"]]);
  // Opened long ago and delivered a minute ago: it stays, and the one delivered longest ago is left out.
  const many = Array.from({ length: FINISHED_SHOWN }, (_, i) => ticket(`d${i}`, "delivered", 100 - i / 10, 50 + i / 10));
  const { tasks, older } = cutFinished([...many, ticket("old", "delivered", 5000, 0.01)]);
  assert.equal(older, true);
  assert.ok(tasks.some((t) => t.id === "old") && !tasks.some((t) => t.id === `d${FINISHED_SHOWN - 1}`));
});

test("the files added to one request are one row, and work she will not use is seen on its ticket", () => {
  const file = (id: string, task_id?: string) => ({ kind: "file" as const, id, agent_id: "u", project_id: "p", at: at(1), text: `${id}.jpg`, about: null, ...(task_id ? { task_id } : {}) });
  assert.deepEqual(onePerRequest([file("c", "t"), file("x"), file("b", "t"), file("y"), file("a", "t"), file("z", "v")]).map((n) => [n.id, n.count]), [["c", 3], ["x", undefined], ["y", undefined], ["z", undefined]]);
  assert.equal(placeOf({ kind: "not_used", id: "x", project_id: "p" }), "task:x");
});
