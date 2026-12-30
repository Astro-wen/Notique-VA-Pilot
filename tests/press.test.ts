import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// A row that opens something answers a press through one class. This reads the screens as they are written.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const screens = ["app", "components"].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`)).filter((f) => f.endsWith(".tsx"));
const lines = screens.flatMap((file) => readFileSync(join(root, file), "utf8").split("\n").map((text) => ({ file, text })));
/** The class names in the texts of a line, whole. */
const words = (text: string) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1].split(/\s+/));

/** Not rows. The sidebar has handlers of its own, the others are buttons, chips and choices, which keep a hover of their own. */
const CONTROLS: Record<string, number> = {
  "app/admin/page.tsx": 1,
  "components/AddEventDialog.tsx": 1,
  "components/va/Console.tsx": 2,
  "components/va/Ticket.tsx": 2,
  "components/va/Verify.tsx": 2,
};
/** The menu of the account gets the class with its keys. */
const MENU = "components/UserMenu.tsx";
/** Still to come: the rows of the VA and the admin. */
const LATER = ["CorrectedList", "Done", "OpenQuestions", "Queue", "Today", "Verify", "Projects", "Checkin"].map((f) => `components/va/${f}.tsx`);

test("The hover of a row stands in one place, and only controls have one of their own", () => {
  const own = lines.filter(({ text }) => words(text).some((w) => w.some((c) => /^hover:bg-(page(\/\d+)?|\[#fafafa\])$/.test(c)))).filter(({ file }) => file !== MENU && !LATER.includes(file));
  const found: Record<string, number> = {};
  for (const { file } of own) found[file] = (found[file] ?? 0) + 1;
  assert.deepEqual(found, Object.fromEntries(Object.entries(CONTROLS).filter(([file]) => !LATER.includes(file))));
});

test("What fills its line and starts at the left is a row, and answers a press", () => {
  const rows = lines.filter(({ text }) => !text.includes("<table") && words(text).some((w) => w.includes("text-left") && w.some((c) => c === "w-full" || c.startsWith("w-[calc(100%"))));
  assert.ok(rows.length > 10);
  for (const { file, text } of rows.filter((r) => r.file !== MENU && !LATER.includes(r.file) && r.file !== "components/va/Qc.tsx")) assert.ok(words(text).some((w) => w.includes("row-press")), `${file}: ${text.trim()}`);
});
