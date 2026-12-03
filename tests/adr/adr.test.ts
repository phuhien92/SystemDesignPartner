import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../../docs/adr/", import.meta.url);
const records = readdirSync(dir).filter((f) => /^\d{4}-[a-z0-9-]+\.md$/.test(f)).sort();
const index = readFileSync(new URL("README.md", dir), "utf8");

test("decision record numbers are unique and have no gaps", () => {
  const numbers = records.map((f) => Number(f.slice(0, 4)));
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1));
});

test("every decision record is in the index, with a matching title and a status", () => {
  for (const file of records) {
    assert.ok(index.includes(`(${file})`), `${file} is missing from docs/adr/README.md`);
    const text = readFileSync(new URL(file, dir), "utf8");
    assert.match(text, new RegExp(`^# ${file.slice(0, 4)}\\. `), `${file} title must start with "# ${file.slice(0, 4)}. "`);
    assert.match(text, /## Status\n\n(Proposed|Accepted|Rejected|Superseded by \d{4})\n/, `${file} needs a valid status`);
  }
});

test("every index row points at a file that exists", () => {
  for (const [, file] of index.matchAll(/\]\((\d{4}-[a-z0-9-]+\.md)\)/g)) {
    assert.ok(records.includes(file), `index links to missing ${file}`);
  }
});
