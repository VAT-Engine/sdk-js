import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { URL } from "node:url";
import { parse } from "yaml";
import { verifyReleaseProvenance } from "../scripts/verify-release-provenance.mjs";

const root = new URL("../", import.meta.url);
const readWorkflow = (name) => parse(readFileSync(new URL(`.github/workflows/${name}.yml`, root), "utf8"));

test("only the protected, explicitly enabled manual workflow can publish", () => {
  const producer = readWorkflow("npm-candidate");
  const publisher = readWorkflow("npm-release");
  assert.deepEqual(producer.permissions, { contents: "read" });
  assert(Object.values(producer.jobs).every(job => !job.permissions && !job.environment));
  assert.deepEqual(Object.keys(publisher.on), ["workflow_dispatch"]);
  assert.deepEqual(publisher.permissions, {});
  assert.deepEqual(Object.keys(publisher.jobs), ["publish"]);
  assert.match(publisher.jobs.publish.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(publisher.jobs.publish.if, /vars\.SDK_NPM_PUBLISH_ENABLED == 'true'/u);
  assert.match(publisher.jobs.publish.if, /inputs\.package == 'sdk' && vars\.SDK_NPM_FIRST_DIRECT_ENABLED == 'true'/u);
  assert.match(publisher.jobs.publish.if, /inputs\.authentication == 'oidc' && vars\.SDK_NPM_FIRST_DIRECT_ENABLED != 'true'/u);
  const secretSteps = publisher.jobs.publish.steps.filter(step => step.env?.SDK_NPM_FIRST_DIRECT_TOKEN);
  assert.equal(secretSteps.length, 1);
  assert.match(secretSteps[0].env.SDK_NPM_FIRST_DIRECT_TOKEN, /inputs\.authentication == 'first-direct'/u);
  assert.match(publisher.jobs.publish.if, /github\.ref_protected/u);
  assert.match(publisher.jobs.publish.if, /vars\.SDK_NPM_RELEASE_COMMIT == github\.sha/u);
  assert.equal(publisher.jobs.publish.environment, "npm-release");
  assert.equal(publisher.jobs.publish.permissions["id-token"], "write");
  const disabled = spawnSync("bash", ["scripts/publish-reviewed-package.sh"], {
    cwd: root, env: { ...process.env, GITHUB_ACTIONS: "false" }, encoding: "utf8",
  });
  assert.equal(disabled.status, 1, disabled.stderr);
});

test("first Direct release sends its secret only to publish after confirming both registry paths are absent", () => {
  const directory = mkdtempSync(join(tmpdir(), "npm-first-direct-"));
  try {
    const stub = join(directory, "stub");
    writeFileSync(stub, `#!/bin/bash
set -eu
test -z "\${SDK_NPM_FIRST_DIRECT_TOKEN:-}"
case "\${0##*/}" in
  node)
    test -z "\${NODE_AUTH_TOKEN:-}"
    if [[ "$1" == --version ]]; then printf '%s\\n' v26.13.1; fi ;;
  curl)
    test -z "\${NODE_AUTH_TOKEN:-}"
    case "\${!#}" in
      */0.1.0)
        if [[ -f "$RELEASE_TEST_MARKER" && -f "$RELEASE_TEST_MARKER.waited" ]]; then
          printf '%s' "$VERSION_METADATA" > "$6"
          printf 200
        elif [[ -f "$RELEASE_TEST_MARKER" ]]; then
          : > "$RELEASE_TEST_MARKER.waited"
          printf 404
        else
          printf 404
        fi ;;
      https://registry.npmjs.org/%40vat-engine%2Fsdk)
        if [[ -f "$RELEASE_TEST_MARKER" ]]; then
          if [[ -f "$RELEASE_TEST_MARKER.package-waited" ]]; then
            printf '%s' '{"dist-tags":{"latest":"0.1.0"}}' > "$6"
            printf 200
          else
            : > "$RELEASE_TEST_MARKER.package-waited"
            printf 404
          fi
        else
          printf '%s' "$PACKAGE_STATUS"
        fi ;;
      *) exit 91 ;;
    esac ;;
  npm)
    case "$1" in
      --version) printf '%s\\n' 11.20.0 ;;
      root) printf '%s\\n' /unused ;;
      publish)
        [[ "$*" == *" --tag latest --provenance "* ]]
        [[ "\${NODE_AUTH_TOKEN:-}" == "$EXPECTED_AUTH" ]]
        test ! -f "$RELEASE_TEST_MARKER"
        if [[ "$MOCK_PUBLISH_SUCCESS" != true ]]; then exit 73; fi
        : > "$RELEASE_TEST_MARKER" ;;
      install)
        test -z "\${NODE_AUTH_TOKEN:-}"
        test -f "$RELEASE_TEST_MARKER.waited" && test -f "$RELEASE_TEST_MARKER.package-waited"
        exit 74 ;;
      *) exit 92 ;;
    esac ;;
  sleep) test "$1" = 5 ;;
esac
`, { mode: 0o700 });
    for (const command of ["node", "curl", "npm", "sleep"]) {
      symlinkSync(stub, join(directory, command));
    }
    const archive = "synthetic release bytes";
    writeFileSync(join(directory, "vat-engine-sdk-0.1.0.tgz"), archive);
    const commit = "b".repeat(40);
    const run = (overrides = {}) => spawnSync("bash", ["scripts/publish-reviewed-package.sh", directory], {
      cwd: root,
      env: {
        ...process.env,
        PATH: directory + ":" + process.env.PATH,
        GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REPOSITORY: "VAT-Engine/sdk-js",
        GITHUB_REF: "refs/heads/main", GITHUB_REF_PROTECTED: "true", GITHUB_SHA: commit,
        SDK_NPM_PUBLISH_ENABLED: "true", SDK_NPM_RELEASE_COMMIT: commit,
        ACTIONS_ID_TOKEN_REQUEST_URL: "fixture", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "fixture",
        RELEASE_PACKAGE: "sdk", SDK_NPM_AUTHENTICATION: "first-direct", SDK_NPM_FIRST_DIRECT_ENABLED: "true",
        SDK_NPM_FIRST_DIRECT_TOKEN: "fixture-secret", EXPECTED_AUTH: "fixture-secret", PACKAGE_STATUS: "404",
        MOCK_PUBLISH_SUCCESS: "false",
        RELEASE_TEST_MARKER: join(directory, "published"),
        VERSION_METADATA: JSON.stringify({
          name: "@vat-engine/sdk", version: "0.1.0",
          dist: { integrity: "sha512-" + createHash("sha512").update(archive).digest("base64") },
        }),
        APPROVED_SHA256: createHash("sha256").update(archive).digest("hex"),
        APPROVED_SHA512: createHash("sha512").update(archive).digest("hex"),
        ...overrides,
      },
      encoding: "utf8",
    });
    let outcome = run();
    assert.equal(outcome.status, 73, outcome.stderr);
    outcome = run({ SDK_NPM_AUTHENTICATION: "oidc", SDK_NPM_FIRST_DIRECT_ENABLED: "false", EXPECTED_AUTH: "" });
    assert.equal(outcome.status, 73, outcome.stderr);
    for (const overrides of [
      { SDK_NPM_FIRST_DIRECT_ENABLED: "false" },
      { RELEASE_PACKAGE: "durable" },
      { SDK_NPM_AUTHENTICATION: "oidc" },
      { GITHUB_REF: "refs/heads/staging" },
      { SDK_NPM_FIRST_DIRECT_TOKEN: "" },
      { PACKAGE_STATUS: "200" },
      { PACKAGE_STATUS: "503" },
      { APPROVED_SHA512: "0".repeat(128) },
    ]) {
      outcome = run(overrides);
      assert.equal(outcome.status, 1, JSON.stringify(overrides) + outcome.stderr);
      assert.doesNotMatch(outcome.stdout + outcome.stderr, /fixture-secret/u);
    }
    outcome = run({ MOCK_PUBLISH_SUCCESS: "true", VERSION_METADATA: "{}" });
    assert.equal(outcome.status, 1, outcome.stderr);
    rmSync(join(directory, "published"));
    rmSync(join(directory, "published.waited"));

    outcome = run({ MOCK_PUBLISH_SUCCESS: "true" });
    assert.equal(outcome.status, 74, outcome.stderr);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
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
