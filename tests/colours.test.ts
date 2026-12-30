import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const css = readFileSync(join(root, "app/globals.css"), "utf8");
const token = (name: string) => {
  const hex = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6});`, "i"))?.[1];
  assert.ok(hex, `app/globals.css names --color-${name}`);
  return hex.toLowerCase();
};

/** How far two colours stand apart, by the WCAG formula. Text needs 4.5. */
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const readable = (text: string, on: string, what: string) => assert.ok(contrast(text, on) >= 4.5, `${what}: ${contrast(text, on).toFixed(2)} to 1`);

test("every text colour can be read on the page and on white", () => {
  for (const name of ["ink", "ink-2", "ink-3", "accent", "ok", "warn", "bad"]) {
    readable(token(name), "#ffffff", `${name} on white`);
    readable(token(name), token("page"), `${name} on the page`);
  }
});

test("links can be read on the soft grounds they stand on, and white on the blue", () => {
  readable(token("accent"), token("accent-soft"), "accent on accent-soft");
  readable(token("accent"), token("warn-soft"), "accent on warn-soft");
  readable("#ffffff", token("accent"), "white on accent");
  readable(token("ink"), token("found"), "a word found in a transcript");
});

test("the hint in an empty field can be read", () => {
  const hints = [...readFileSync(join(root, "components/ui.tsx"), "utf8").matchAll(/placeholder:text-(?:\[(#[0-9a-f]{6})\]|([a-z][a-z0-9-]*))/gi)];
  assert.ok(hints.length > 0, "components/ui.tsx names the colour of the hint");
  for (const [all, hex, name] of hints) readable(hex ?? token(name), "#ffffff", all);
});

test("the edge of a control stands out on every ground a control stands on", () => {
  for (const ground of ["#ffffff", token("page"), token("warn-soft"), token("accent-soft")]) {
    assert.ok(contrast(token("control"), ground) >= 3.1, `control on ${ground}: ${contrast(token("control"), ground).toFixed(2)} to 1`);
    assert.ok(contrast(token("control-bad"), ground) >= 3, `control-bad on ${ground}: ${contrast(token("control-bad"), ground).toFixed(2)} to 1`);
  }
});

test("fields, buttons and choices take the colour of their edge from the token", () => {
  const ui = readFileSync(join(root, "components/ui.tsx"), "utf8");
  assert.match(ui, /const inputBase = "[^"]*\bborder border-control /);
  assert.match(ui, /\boutline: cx\("[^"]*\bborder [^"]*", off \? "border-line-strong" : "border-control"\)/);
  assert.match(ui, /\bdanger: cx\("[^"]*\bborder [^"]*", off \? "border-control-bad-off" : "border-control-bad"\)/);
  // These keep an edge of their own: the dashed boxes that wait for files or a draft, a list, and the card of a client.
  const own: Record<string, string[]> = {
    "components/AddEventDialog.tsx": ["line-strong", "line-strong"],
    "components/agent/RequestFiles.tsx": ["line"],
    "components/va/DraftPanel.tsx": ["line-strong"],
    "components/va/Projects.tsx": ["line"],
  };
  const files = ["app", "components"].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f))).filter((f) => f.endsWith(".tsx"));
  let seen = 0;
  for (const f of files) {
    const found: string[] = [];
    for (const line of readFileSync(join(root, f), "utf8").split("\n")) {
      // Cards have rounder corners. What is typed in, pressed or chosen has these two, or is a button.
      if (!/["\s]border["\s]/.test(line) || !/\brounded-(?:md|full)\b|["\s]btn["\s]|<button\b/.test(line)) continue;
      seen++;
      for (const [, state, colour] of line.matchAll(/["\s!]((?:[\w-]+:)*)!?border-(\[[^\]]+\]|[a-z][\w-]*)/g)) {
        if (/^(?:dashed|solid|[xytblr])$|^[xytblr]-/.test(colour) || state.includes("disabled:")) continue;
        if (!["control", "transparent", "accent"].includes(colour) && !(state.includes("hover:") && colour === "ink-3")) found.push(colour);
      }
    }
    assert.deepEqual(found, own[f] ?? [], f);
  }
  assert.ok(seen > 10, "the edges of the controls were read");
  assert.match(readFileSync(join(root, "components/va/Checkin.tsx"), "utf8"), /const quiet = "border border-transparent group-hover:border-control group-focus-within:border-control pointer-coarse:border-control"/);
});

test("the blue is written once, in globals.css, and the old colours nowhere", () => {
  const files = ["app", "components", "lib"].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f))).filter((f) => /\.(tsx?|css)$/.test(f));
  assert.ok(files.length > 50, "the files of the product were read");
  // The same colours as hex and as the three numbers of rgb().
  const typed = /#4b75f2|#9aa0a6|#2f55cc|\b75[, ]\s*117[, ]\s*242\b|\b154[, ]\s*160[, ]\s*166\b|\b47[, ]\s*85[, ]\s*204\b/i;
  const found = files.flatMap((f) =>
    readFileSync(join(root, f), "utf8")
      .split("\n")
      .flatMap((line, i) => (typed.test(line) && !(f === join("app", "globals.css") && /^\s*--color-accent: #2f55cc;$/.test(line)) ? [`${f}:${i + 1}`] : [])),
  );
  assert.deepEqual(found, []);
});

test("on Check-in the words that say a row is in the message do not look like the link beside them", () => {
  const page = readFileSync(join(root, "components/va/Checkin.tsx"), "utf8");
  const state = page.match(/<span className="([^"]*)">\s*<Check [^>]*\/> In your message/)?.[1];
  const link = page.match(/<button className="([^"]*)"[^\n]*>\s*Take out\s*<\/button>/)?.[1];
  assert.ok(state && link, "Check-in names the state and the link");
  assert.match(link, /\btext-accent\b/);
  assert.doesNotMatch(state, /\btext-accent\b/);
  const name = state.match(/\btext-(ink(?:-\d)?)\b/)?.[1];
  assert.ok(name, "the state is written in one of the greys");
  readable(token(name), token("accent-soft"), "the state on the row that is in the message");
});
