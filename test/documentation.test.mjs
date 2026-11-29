import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { URL } from "node:url";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("CORE reference lists all 55 methods with their exact HTTP routes in 14 modules", () => {
  const reference = read("../MD/API_REFERENCE.md");
  const { methods } = JSON.parse(read("../contract/js-methods.json"));
  const documented = [...reference.matchAll(/^### `([\w.]+)`\n\n\*\*Route:\*\* `([^`]+)`$/gmu)];
  assert.equal(documented.length, 55);
  assert.equal([...reference.matchAll(/^## \w+$/gmu)].length, 14);
  assert.deepEqual(Object.fromEntries(documented.map(([, method, route]) => [route, method])), methods);
});

test("Direct guides document the constructor cap, byte results and automatic strict assertion", () => {
  const reference = read("../MD/API_REFERENCE.md");
  assert.match(reference, /Per-call controls are `signal`, `timeoutMs` and `deadlineMs`\./u);

  for (const path of ["../MD/API_REFERENCE.md", "../README.md", "../MD/GUIDE.md"]) {
    const doc = read(path);
    assert.match(doc, /`maxResponseBytes` as a constructor option on `createVatClient\(\)` or `createHttpTransport\(\)`/u, path);
    assert.match(doc, /up to\s+128 MiB\. The default is 16 MiB\./u, path);
    assert.match(doc, /Binary and CSV responses expose `kind: "bytes"` and `data: Uint8Array`\./u, path);
    assert.match(doc, /prepared download's\s+`bytes`/u, path);
    assert.match(doc, /`X-VAT-Expected-Context` automatically[^.]*\.\s+Leave that header out of call options in strict mode\./u, path);
  }
});
