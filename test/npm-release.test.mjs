import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { test } from "node:test";
import { URL } from "node:url";
import { parse } from "yaml";
import { verifyReleaseProvenance } from "../scripts/verify-release-provenance.mjs";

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

const release = { name: "@vat-engine/sdk", version: "0.1.0", sha512: "a".repeat(128), commit: "b".repeat(40) };
const repository = "https://github.com/VAT-Engine/sdk-js";
const ref = "refs/heads/main";
const workflowPath = ".github/workflows/npm-release.yml";
const provenanceType = "https://slsa.dev/provenance/v1";

function auditReport(change = () => {}) {
  const statement = {
    _type: "https://in-toto.io/Statement/v1",
    predicateType: provenanceType,
    subject: [{ name: "pkg:npm/%40vat-engine/sdk@0.1.0", digest: { sha512: release.sha512 } }],
    predicate: {
      buildDefinition: {
        buildType: "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: { workflow: { repository, ref, path: workflowPath } },
        internalParameters: { github: { event_name: "workflow_dispatch" } },
        resolvedDependencies: [{ uri: `git+${repository}@${ref}`, digest: { gitCommit: release.commit } }],
      },
      runDetails: { builder: { id: "https://github.com/actions/runner/github-hosted" } },
    },
  };
  change(statement);
  const bundle = { dsseEnvelope: {
    payloadType: "application/vnd.in-toto+json", payload: Buffer.from(JSON.stringify(statement)).toString("base64"),
  } };
  return { invalid: [], missing: [], verified: [{
    name: release.name, version: release.version, registry: "https://registry.npmjs.org/",
    attestationBundles: [{ predicateType: provenanceType, bundle }],
  }] };
}

test("publisher binds the npm-verified provenance and its Fulcio signer to the approved release", async () => {
  const report = auditReport();
  let verifierCalls = 0;
  await verifyReleaseProvenance(report, release, async (bundle, options) => {
    verifierCalls++;
    assert.equal(bundle, report.verified[0].attestationBundles[0].bundle);
    assert.equal(options.certificateIssuer, "https://token.actions.githubusercontent.com");
    const identity = new RegExp(options.certificateIdentityURI, "u");
    assert.match(`${repository}/${workflowPath}@${ref}`, identity);
    assert.doesNotMatch(`${repository}/.github/workflows/other.yml@${ref}`, identity);
    assert.doesNotMatch(`${repository}/${workflowPath}@refs/heads/dev`, identity);
    assert.doesNotMatch(`https://githubXcom/VAT-Engine/sdk-js/${workflowPath}@${ref}`, identity);
    const claims = options.certificateOIDs;
    assert.deepEqual(claims["1.3.6.1.4.1.57264.1.13"], Buffer.concat([Buffer.from([0x0c, 40]), Buffer.from(release.commit)]));
    assert.equal(claims["1.3.6.1.4.1.57264.1.14"].subarray(2).toString(), ref);
    assert.equal(claims["1.3.6.1.4.1.57264.1.12"].subarray(2).toString(), repository);
  });
  assert.equal(verifierCalls, 1);
  await assert.rejects(verifyReleaseProvenance(report, release, async () => {
    throw new Error("certificate belongs to a different workflow");
  }), /certificate belongs to a different workflow/u);
});

test("matching npm integrity cannot authorize missing, unsupported or mismatched release provenance", async () => {
  const rejectBeforeSigner = async () => assert.fail("Rejected statement reached Sigstore verification");
  for (const change of [
    s => { s.predicate.buildDefinition.externalParameters.workflow.repository = "https://github.com/other/sdk-js"; },
    s => { s.predicate.buildDefinition.externalParameters.workflow.ref = "refs/heads/develop"; },
    s => { s.predicate.buildDefinition.externalParameters.workflow.path = ".github/workflows/other.yml"; },
    s => { s.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = "c".repeat(40); },
    s => { s.predicate.buildDefinition.internalParameters.github.event_name = "push"; },
    s => { s.subject[0].name = "pkg:npm/%40vat-engine/sdk@0.1.1"; },
    s => { s.subject[0].digest.sha512 = "c".repeat(128); },
    s => { s.predicateType = "https://slsa.dev/provenance/v0.2"; },
  ]) {
    await assert.rejects(verifyReleaseProvenance(auditReport(change), release, rejectBeforeSigner), { code: "ERR_ASSERTION" });
  }
  const missing = auditReport();
  const [bundle] = missing.verified[0].attestationBundles;
  bundle.predicateType = "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";
  await assert.rejects(verifyReleaseProvenance(missing, release, rejectBeforeSigner), /Expected one SLSA v1/u);
});
