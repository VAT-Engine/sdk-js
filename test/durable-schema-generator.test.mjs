import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const generator = "scripts/generate-durable-schema.mjs";
const schema = "packages/durable/src/committed-supply-schema.ts";
const openapi = "contract/openapi.yaml";
const manifestPath = "contract/manifest.json";
const corpusPath = "contract/durable/v1/cases.json";

test("durable v1 generation rejects unreviewed pins even with matching contract metadata", (t) => {
  const checkout = mkdtempSync(join(tmpdir(), "vat-durable-schema-"));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  for (const path of [generator, schema, openapi, manifestPath, corpusPath]) {
    const destination = join(checkout, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(root, path), destination);
  }
  symlinkSync(join(root, "node_modules"), join(checkout, "node_modules"), "junction");
  const generate = (...args) => spawnSync(process.execPath, [generator, ...args], { cwd: checkout, encoding: "utf8" });

  const approved = generate("--check");
  assert.equal(approved.status, 0, approved.stderr);
  const retainedSchema = readFileSync(join(checkout, schema));

  const manifest = JSON.parse(readFileSync(join(checkout, manifestPath), "utf8"));
  const corpus = JSON.parse(readFileSync(join(checkout, corpusPath), "utf8"));
  const writeJson = (path, value) => writeFileSync(join(checkout, path), JSON.stringify(value));
  const source = readFileSync(join(checkout, openapi), "utf8");
  const changed = source.replace("- url: https://api.vat-engine.app", "- url: https://unreviewed.invalid");
  assert.notEqual(changed, source);
  const changedSha256 = createHash("sha256").update(changed).digest("hex");
  writeFileSync(join(checkout, openapi), changed);
  manifest.artifact.sha256 = manifest.files["openapi.yaml"] = changedSha256;
  manifest.source.revision = `sha256:${changedSha256}`;
  writeJson(manifestPath, manifest);
  writeJson(corpusPath, { ...corpus, openapiDocumentationSha256: changedSha256 });

  const unreviewed = generate();
  assert.equal(unreviewed.status, 1);
  assert.match(unreviewed.stderr, /OpenAPI is not approved for the durable v1 identity/);
  assert.deepEqual(readFileSync(join(checkout, schema)), retainedSchema);

  writeJson(corpusPath, { ...corpus, contractSha256: changedSha256, openapiDocumentationSha256: changedSha256 });
  const rewrittenIdentity = generate();
  assert.equal(rewrittenIdentity.status, 1);
  assert.match(rewrittenIdentity.stderr, /The qualified durable v1 contract identity is fixed/);
  assert.deepEqual(readFileSync(join(checkout, schema)), retainedSchema);
});
