import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { test } from "node:test";
import { URL } from "node:url";
import { parse } from "yaml";

const root = new URL("../", import.meta.url);
const readWorkflow = (name) => parse(readFileSync(new URL(`.github/workflows/${name}.yml`, root), "utf8"));

test("the candidate workflow cannot publish and the manual publisher is disabled", () => {
  const producer = readWorkflow("npm-candidate");
  const publisher = readWorkflow("npm-release");
  assert.deepEqual(producer.permissions, { contents: "read" });
  assert(Object.values(producer.jobs).every(job => !job.permissions && !job.environment));
  assert.deepEqual(Object.keys(publisher.on), ["workflow_dispatch"]);
  assert.deepEqual(publisher.permissions, {});
  assert.deepEqual(Object.keys(publisher.jobs), ["publish"]);
  assert.match(publisher.jobs.publish.if, /^false && /u);
  assert.match(publisher.jobs.publish.if, /github\.ref_protected/u);
  assert.match(publisher.jobs.publish.if, /vars\.SDK_NPM_RELEASE_COMMIT == github\.sha/u);
  assert.equal(publisher.jobs.publish.environment, "npm-release");
  assert.equal(publisher.jobs.publish.permissions["id-token"], "write");
  const disabled = spawnSync("bash", ["scripts/publish-reviewed-package.sh"], {
    cwd: root, env: { ...process.env, GITHUB_ACTIONS: "false" }, encoding: "utf8",
  });
  assert.equal(disabled.status, 1, disabled.stderr);
});

test("the publisher only accepts a successful manual candidate run for the exact main commit", () => {
  const repo = "VAT-Engine/sdk-js";
  const sha = "a".repeat(40);
  const producer = {
    path: ".github/workflows/npm-candidate.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: sha,
    status: "completed",
    conclusion: "success",
    repository: { full_name: repo },
    head_repository: { full_name: repo },
    run_attempt: 2,
  };
  const accept = (run) => spawnSync("bash", ["scripts/check-release-run.sh", "-"], {
    cwd: root, env: { ...process.env, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha },
    encoding: "utf8", input: JSON.stringify(run),
  });
  const approved = accept(producer);
  assert.equal(approved.status, 0, approved.stderr);
  assert.equal(approved.stdout.trim(), "name=npm-candidates-2");
  for (const mismatch of [
    { event: "pull_request" },
    { head_branch: "release-test" },
    { head_repository: { full_name: "unreviewed/sdk-js" } },
    { head_sha: "b".repeat(40) },
    { path: ".github/workflows/verify.yml" },
    { status: "in_progress" },
    { conclusion: "failure" },
    { run_attempt: "1" },
  ]) {
    const denied = accept({ ...producer, ...mismatch });
    assert.notEqual(denied.status, 0, JSON.stringify(mismatch));
    assert.equal(denied.stdout, "");
  }
});
