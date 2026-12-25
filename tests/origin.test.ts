import assert from "node:assert/strict";
import { test } from "node:test";
import { OPENED_LINE, forHerToRead, originLine } from "@/lib/client/origin";
import type { Task } from "@/lib/types";

const TITLE = "Texts with Carl and Joan";
const opened = (extra: Partial<Task> = {}) => ({ status: "received", requested_via: "auto", is_request: false, day_kind: "by", origin_event_id: "e1", origin_event_title: TITLE, created_by: null, ...extra }) as Task;

test("a request says that she promised it only when it came from a promise", () => {
  assert.equal(originLine(opened()), `Opened because you promised this in "${TITLE}".`);
  assert.equal(originLine(opened({ day_kind: null })), `Opened because you promised this in "${TITLE}".`);
  assert.equal(originLine(opened({ is_request: true })), `Opened because you asked for this in "${TITLE}".`);
  // The day of a showing or an appointment.
  assert.equal(originLine(opened({ day_kind: "for" })), `From "${TITLE}"`);
  // A suggestion, before and after she sent it.
  assert.equal(originLine(opened({ status: "suggested", requested_via: null })), `Suggested follow-up from "${TITLE}"`);
  assert.equal(originLine(opened({ requested_via: "in_app" })), `From "${TITLE}"`);
  assert.equal(originLine(opened({ origin_event_id: null, origin_event_title: null })), null);
});

test("she reads her own words, and not what was written for the assistant", () => {
  assert.equal(forHerToRead(opened()), false);
  assert.equal(forHerToRead(opened({ requested_via: "in_app" })), false);
  // Its conversation was deleted since.
  assert.equal(forHerToRead(opened({ requested_via: "in_app", origin_event_id: null })), false);
  assert.equal(forHerToRead(opened({ requested_via: "in_app", origin_event_id: null, created_by: "u1" })), true);
  assert.equal(forHerToRead(opened({ requested_via: "watch", origin_event_id: null })), true);
});

test("the opening line of a thread is known in both wordings", () => {
  for (const line of [`Barbara promised this in "${TITLE}".`, `Barbara asked for this in "${TITLE}".`, `Opened automatically from "${TITLE}", where this was promised to the client.`, "Opened automatically because a watched condition was met.", "Something you were watching for happened."]) assert.ok(OPENED_LINE.test(line), line);
  for (const line of ["Barbara asked for changes.", "Patrick delivered the work."]) assert.ok(!OPENED_LINE.test(line), line);
});
