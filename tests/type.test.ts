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
