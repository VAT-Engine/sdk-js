import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const repository = "https://github.com/VAT-Engine/sdk-js";
const ref = "refs/heads/main";
const workflowPath = ".github/workflows/npm-release.yml";
const provenanceType = "https://slsa.dev/provenance/v1";
const registry = /^https:\/\/registry\.npmjs\.org\/?$/u;

// Fulcio encodes these OIDs as DER UTF8String. The fixed values and Git SHA fit in the short form.
function derUtf8(text) {
  const bytes = Buffer.from(text, "utf8");
  assert(bytes.length < 128);
  return Buffer.concat([Buffer.from([0x0c, bytes.length]), bytes]);
}

export async function verifyReleaseProvenance(report, { name, version, sha512, commit }, verifySigner) {
  assert(/^@vat-engine\/[a-z-]+$/u.test(name) && /^\d+\.\d+\.\d+(?:-alpha\.\d+)?$/u.test(version));
  assert(/^[0-9a-f]{128}$/u.test(sha512) && /^[0-9a-f]{40}$/u.test(commit));
  assert.deepEqual(report.invalid, [], "npm signature verification reported invalid entries");
  assert.deepEqual(report.missing, [], "npm signature verification reported missing entries");
  const entries = report.verified.filter(entry => entry.name === name && entry.version === version);
  assert(entries.length === 1 && registry.test(entries[0].registry), "Expected one verified registry package");
  const attestations = entries[0].attestationBundles.filter(attestation => attestation.predicateType === provenanceType);
  assert.equal(attestations.length, 1, "Expected one SLSA v1 provenance attestation");
  const { bundle } = attestations[0];
  const envelope = bundle.dsseEnvelope;
  assert.equal(envelope?.payloadType, "application/vnd.in-toto+json", "Unsupported provenance envelope");
  const statement = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
  assert.equal(statement._type, "https://in-toto.io/Statement/v1", "Unsupported provenance statement");
  assert.equal(statement.predicateType, provenanceType, "Unsupported provenance predicate");
  assert.deepEqual(statement.subject, [
    { name: `pkg:npm/${name.replace(/^@/u, "%40")}@${version}`, digest: { sha512 } },
  ], "Provenance subject must match the approved package, version and tarball SHA-512");
  const { buildDefinition, runDetails } = statement.predicate;
  assert.equal(buildDefinition.buildType, "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1");
  assert.deepEqual(buildDefinition.externalParameters.workflow, { repository, ref, path: workflowPath },
    "Provenance workflow must match the approved repository, ref and path");
  assert.deepEqual(buildDefinition.resolvedDependencies, [{ uri: `git+${repository}@${ref}`, digest: { gitCommit: commit } }],
    "Provenance source must match the approved commit");
  assert.equal(buildDefinition.internalParameters.github.event_name, "workflow_dispatch");
  assert.equal(runDetails.builder.id, "https://github.com/actions/runner/github-hosted");

  // Reverify the very same bundle with Fulcio's authenticated OIDC claims. The signed statement
  // alone is supplied by the signer and can describe a repository other than the signer's.
  const signer = `${repository}/${workflowPath}@${ref}`.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  await verifySigner(bundle, {
    certificateIdentityURI: `^${signer}$`,
    certificateIssuer: "https://token.actions.githubusercontent.com",
    certificateOIDs: {
      "1.3.6.1.4.1.57264.1.10": derUtf8(commit), // Build Signer Digest
      "1.3.6.1.4.1.57264.1.11": derUtf8("github-hosted"),
      "1.3.6.1.4.1.57264.1.12": derUtf8(repository),
      "1.3.6.1.4.1.57264.1.13": derUtf8(commit), // Source Repository Digest
      "1.3.6.1.4.1.57264.1.14": derUtf8(ref),
      "1.3.6.1.4.1.57264.1.20": derUtf8("workflow_dispatch"),
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [reportPath, npmRoot, name, version, sha512, commit] = process.argv.slice(2);
  const npmRequire = createRequire(resolve(npmRoot, "npm", "package.json"));
  assert.equal(npmRequire("./package.json").version, "11.20.0");
  await verifyReleaseProvenance(JSON.parse(readFileSync(reportPath, "utf8")), { name, version, sha512, commit },
    npmRequire("sigstore").verify);
}
