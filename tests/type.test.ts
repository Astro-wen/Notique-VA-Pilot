import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The sizes of text stand in one place. This reads the styles and the screens as they are written.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "app/globals.css"), "utf8");
const tsx = (dir: string) => readdirSync(join(root, dir)).filter((f) => f.endsWith(".tsx")).map((f) => `${dir}/${f}`);

const values = (head: string) => {
  const at = css.indexOf(head);
  assert.ok(at >= 0, `${head} is gone`);
  return Object.fromEntries([...css.slice(at, css.indexOf("}", at)).matchAll(/--type-([\w-]+): ([^;]+);/g)].map((m) => [m[1], m[2]]));
};
const px = (v: string) => parseFloat(v) * (v.endsWith("rem") ? 16 : 1);
const roles = [...css.matchAll(/--text-((?:read|note|title)[\w-]*): var\(--type-([\w-]+)\);/g)].map((m) => m[1]);
const user = values(":root:has([data-user-screen]) {");

test("On touch a User reads and answers at 16, and what stands beside it is 14", () => {
  assert.ok(roles.length > 10);
  for (const role of roles.filter((r) => !r.startsWith("title"))) assert.equal(px(user[role]), role.startsWith("read") ? 16 : 14, role);
  assert.equal(px(user.page), 16);
  assert.equal(px(user["title-sm"]), 20);
});

// What a mouse gets, and what the VA and the admin get with a finger. Only the sizes of the User's screens above may differ.
const MOUSE = { page: "14px", "read-row": "1.25rem", "read-drop": "2px", title: "1.25rem", "title-sm": "1.125rem", "title-sm-line": "calc(1.75 / 1.125)", "title-xs": "1rem", "read-lg": "15px", read: "0.875rem", "read-line": "calc(1.25 / 0.875)", "read-up": "0.875rem", "read-up-line": "calc(1.25 / 0.875)", "read-up2": "0.875rem", "read-up2-line": "calc(1.25 / 0.875)", "read-sm": "13px", "read-sm-up": "13px", "read-sm-up2": "13px", "read-xs-up": "0.75rem", "read-xs-up-line": "calc(1 / 0.75)", "read-xs-up2": "0.75rem", "read-xs-up2-line": "calc(1 / 0.75)", "note-lg": "0.875rem", "note-lg-line": "calc(1.25 / 0.875)", note: "13px", "note-up": "13px", "note-sm": "0.75rem", "note-sm-line": "calc(1 / 0.75)", "note-sm-up": "0.75rem", "note-sm-up-line": "calc(1 / 0.75)", "note-sm-up2": "0.75rem", "note-sm-up2-line": "calc(1 / 0.75)" };
const CONSOLE_TOUCH = { "read-up": "15px", "read-up2": "1rem", "read-up2-line": "1.5", "read-sm-up": "0.875rem", "read-sm-up-line": "calc(1.25 / 0.875)", "read-sm-up2": "15px", "read-xs-up": "13px", "read-xs-up2": "0.875rem", "read-xs-up2-line": "calc(1.25 / 0.875)", "note-up": "0.875rem", "note-up-line": "calc(1.25 / 0.875)", "note-sm-up": "13px", "note-sm-up2": "0.875rem", "note-sm-up2-line": "calc(1.25 / 0.875)" };

test("With a mouse, and on touch in the console and for the admin, every size is the released one", () => {
  assert.deepEqual(values(":root {"), MOUSE);
  assert.deepEqual(values("@media (pointer: coarse) {\n  :root {"), CONSOLE_TOUCH);
});

test("Lines are broken without a lone last word on the User's screens only, and not in a field", () => {
  const rules = [...css.matchAll(/([^{}]*)\{\s*text-wrap-style: (\w+);\s*\}/g)].map((m) => [m[1].split("*/").pop()!.trim(), m[2]]);
  assert.deepEqual(rules, [[":root:has([data-user-screen])", "pretty"], [":root:has([data-user-screen]) :is(input, textarea, select)", "auto"]]);
  assert.doesNotMatch(css, /text-wrap: pretty/);
});

test("The sizes of the User hold on the User's screens, and not in the console or for the admin", () => {
  const marked = ["app/page.tsx", "app/not-found.tsx", "app/agent/page.tsx", "app/help/page.tsx", "app/login/page.tsx", "app/p/page.tsx"];
  for (const f of marked) assert.match(readFileSync(join(root, f), "utf8"), /data-user-screen/, f);
  const others = ["app/layout.tsx", "app/va/page.tsx", "app/admin/page.tsx", "app/setup/page.tsx", ...tsx("components"), ...tsx("components/va"), ...tsx("components/agent"), ...tsx("components/admin")];
  for (const f of others) assert.doesNotMatch(readFileSync(join(root, f), "utf8"), /data-user-screen/, f);
});

test("A screen of the User names the role of a text, not its size", () => {
  // The logo and the initials are marks. The welcome, the sending screens and the shared page have headings of their own.
  const own: Record<string, string[]> = {
    "app/login/page.tsx": ["text-lg"],
    "app/not-found.tsx": ["text-lg"],
    "app/p/page.tsx": ["text-2xl"],
    "components/AddEventDialog.tsx": ["text-[19px]", "text-[17px]"],
    "components/Coach.tsx": ["text-[15px]", "text-[17px]", "text-base", "text-base"],
    "components/Session.tsx": ["text-lg"],
    "components/UserMenu.tsx": ["text-xs"],
    "components/ui.tsx": ["text-[13px]"],
  };
  const screens = ["app/agent/page.tsx", "app/help/page.tsx", "app/login/page.tsx", "app/not-found.tsx", "app/p/page.tsx", ...tsx("components"), ...tsx("components/agent")];
  // A file elsewhere that begins to use the roles is held to them as well.
  const others = ["app", "components"].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`)).filter((f) => f.endsWith(".tsx") && /\btext-(?:read|note|title)\b/.test(readFileSync(join(root, f), "utf8")));
  for (const f of new Set([...screens, ...others]))
    assert.deepEqual(readFileSync(join(root, f), "utf8").match(/\btext-(?:\[[\d.]+(?:px|rem)\]|(?:xs|sm|base|lg|[2-9]?xl)\b)/g) ?? [], own[f] ?? [], f);
});
