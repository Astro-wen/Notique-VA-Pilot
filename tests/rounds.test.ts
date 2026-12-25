import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryRounds, earlierLabel } from "@/lib/client/rounds";
import type { FileRow } from "@/lib/types";

test("c45: only the files of the latest delivery stand first, for the User and on the ticket", () => {
  const at = (m: number) => `2026-12-28T10:${String(m).padStart(2, "0")}:00Z`;
  const file = (id: string, m: number) => ({ id, name: "Recent sales.txt", created_at: at(m) }) as FileRow;
  const line = (m: number, body = "Toby Desk delivered the work.") => ({ sender_role: "system" as const, body, created_at: at(m) });
  const ids = (r: ReturnType<typeof deliveryRounds>) => [r.latest.map((f) => f.id), r.earlier.map((f) => f.id)];
  const files = [file("one", 1), file("two", 11)];
  assert.deepEqual(ids(deliveryRounds({ messages: [line(2), line(5, "Ruth asked for changes."), line(12)] }, files)), [["two"], ["one"]]);
  assert.deepEqual(ids(deliveryRounds({ messages: [line(12)] }, files)), [["two", "one"], []]);
  assert.deepEqual([earlierLabel(1, false), earlierLabel(3, false), earlierLabel(1, true)], ["Show 1 earlier version", "Show 3 earlier versions", "Hide earlier versions"]);
});
