import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { log } from "node:console";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { URL } from "node:url";

const [archivePath, sourceCommit, mode] = process.argv.slice(2);
assert(archivePath && /^[0-9a-f]{40}$/.test(sourceCommit) && (mode === undefined || mode === "--write"));
const directory = resolve(archivePath);
const packages = JSON.parse(readFileSync(new URL("npm-release-packages.json", import.meta.url), "utf8"));
const files = Object.values(packages).map(({ filename }) => filename);
const records = ["SOURCE_COMMIT", "SHA256SUMS", "SHA512SUMS"];
assert.deepEqual(readdirSync(directory).sort(), (mode === "--write" ? files : files.concat(records)).sort());
const sha256 = [];
const sha512 = [];
for (const [key, entry] of Object.entries(packages)) {
  const archive = join(directory, entry.filename);
  const tar = (...args) => execFileSync("tar", [...args, archive], { encoding: "utf8" }).trimEnd().split("\n");
  assert.deepEqual(tar("-tzf").sort(), entry.files, entry.name);
  assert(tar("-tvzf").every(line => line.startsWith("-")), "Archives may contain only regular files");
  const readPackage = name => execFileSync("tar", ["-xOzf", archive, `package/${name}`], { encoding: "utf8" });
  const manifest = JSON.parse(readPackage("package.json"));
  assert.equal(manifest.name, entry.name);
  assert.equal(manifest.version, entry.version);
  assert.equal(manifest.private, undefined);
  assert.deepEqual(manifest.publishConfig, { access: "public", registry: "https://registry.npmjs.org/" });
  assert.equal(manifest.repository.url, "git+https://github.com/VAT-Engine/sdk-js.git");
  if (entry.directory !== ".") assert.equal(manifest.repository.directory, entry.directory);
  assert.equal(manifest.license, "MIT");
  if (key === "sdk") assert.deepEqual(manifest.dependencies ?? {}, {});
  if (key === "durable-postgres") {
    assert.deepEqual(manifest.peerDependencies, { "@vat-engine/durable": packages.durable.version });
  }
  const install = key === "sdk" ? [entry] : [packages.durable, packages["durable-postgres"]];
  const readme = readPackage("README.md");
  assert.match(readme, /Once [\s\S]*? available in the npm registry [\s\S]*?verified,/u, entry.name);
  assert.deepEqual(readme.match(/^npm install .*$/gmu), [
    "npm install " + install.map(({ name, version }) => `${name}@${version}`).join(" "),
    "npm install --ignore-scripts " + install.map(({ filename }) => `./${filename}`).join(" "),
  ], entry.name);
  const [releaseNotes] = readPackage("CHANGELOG.md").split("\n## ").slice(1);
  assert.equal(releaseNotes.split("\n")[0], entry.version, entry.name);
  assert.doesNotMatch(releaseNotes, /\bunpublished\b|\bpublication\b[^.]*\bpending\b/iu, entry.name);
  const bytes = readFileSync(archive);
  sha256.push(createHash("sha256").update(bytes).digest("hex") + "  " + entry.filename);
  sha512.push(createHash("sha512").update(bytes).digest("hex") + "  " + entry.filename);
}
const contents = [sourceCommit + "\n", sha256.join("\n") + "\n", sha512.join("\n") + "\n"];
for (const [index, file] of records.entries()) {
  const path = join(directory, file);
  if (mode === "--write") writeFileSync(path, contents[index], { flag: "wx" });
  else assert.equal(readFileSync(path, "utf8"), contents[index], file);
}
log(contents[1].trimEnd());
