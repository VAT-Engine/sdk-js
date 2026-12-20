# npm release preparation

The three packages remain unpublished. Gate A and Gate B acceptance applies to the historical
[qualified archives](GATE_B_QUALIFICATION.md#accepted-identities). Review this PR and the exact
new tarball hashes independently before authorizing a release. The default branch retains its
historical private manifests during review.

| Package | Candidate | Intended dist-tag |
| --- | --- | --- |
| `@vat-engine/sdk` | `0.1.0` | `latest` |
| `@vat-engine/durable` | `0.1.0-alpha.3` | `alpha` |
| `@vat-engine/durable-postgres` | `0.1.0-alpha.3` | `alpha` |

## Reproduce and review

On Linux with Node 26.13.1 and npm 11.20.0, use the full reviewed source commit and an empty
directory outside the checkout.

```sh
bash scripts/build-release-candidates.sh '<40-character-reviewed-commit>' '/path/to/empty-output'
```

The builder packs two independent Git archives with a fixed file mode mask and locked
dependencies. It compares both byte sequences and emits `SOURCE_COMMIT`, `SHA256SUMS` and
`SHA512SUMS`. The verifier checks every package entry, exact versions, public access, MIT
license metadata, repository URLs, Direct dependency independence, and the matching durable
peer. Keep the archives and checksums together. Record the source and hashes in the approval.

The **npm candidate dry run** produces a downloadable artifact and tests its actual tarballs
with independent application installs. Review the supported Node matrix and PostgreSQL 18 results,
including exact frozen request replay, receipt recovery, and dependent corrections. Historical
Gate B verification continues to use the original accepted archives. Match the manifest to the
commit under review and re-download the artifact after any new commit.

## First publication and namespace ownership

1. In npm, verify organization ownership of the `vat-engine` scope and the releasing maintainer's
   2FA and publish permissions. A public registry 404 establishes absence of a public listing.
2. The first release is only `@vat-engine/sdk@0.1.0` with dist-tag `latest`. Use `first-direct`
   on the reviewed protected workflow. It requires the public package and exact version to be
   absent before issuing the first publish. Keep development and testing on local or CI archives.
3. For that run, use a granular npm token limited to the required `vat-engine` package publishing
   permissions, with the shortest available expiry and **Bypass 2FA** for CI direct publish.
   Use the narrowest package or scope access npm offers for creating the unpublished package.
   Save it as `SDK_NPM_FIRST_DIRECT_TOKEN` in the protected GitHub environment `npm-release`.
   Set `SDK_NPM_FIRST_DIRECT_ENABLED=true` only for this run. While it is set, the workflow
   permits only the initial Direct release. It passes the token to the publish command and
   still requires signed GitHub provenance.
4. After the run, remove the GitHub secret and bootstrap variable and revoke the npm token.
   Check the version and its provenance first if the run was interrupted. Subsequent releases
   use `oidc`. In the published package's npm settings, configure GitHub Trusted Publishing with
   organization `VAT-Engine`, repository `sdk-js`, workflow filename `npm-release.yml` and
   environment `npm-release`. Enable direct publishing for that workflow. Schedule setup for
   an approved release window because npm expires new trust configurations without a first
   successful trusted publish. Optionally enforce token restrictions after OIDC is verified.

[Scoped packages](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/) ·
[npm provenance](https://docs.npmjs.com/generating-provenance-statements/) ·
[Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)

## Protected publication

The publishing job is disabled by default. After review and release authorization, use the
protected environment and exact-commit controls below. Configure GitHub environment `npm-release`
for protected `main` only, with a required owner reviewer and administrative bypass disabled.
Use a separate authorized dispatcher if self-approval is disabled. Configure repository variables
`SDK_NPM_RELEASE_COMMIT` for the exact approved workflow/source commit and
`SDK_NPM_PUBLISH_ENABLED=true` only for the authorized window. Keep the main branch protected.

On the exact protected main commit, run **npm candidate dry run** manually. Obtain successful
verification, the same accepted byte digests, and approval tied to that source and artifact.
This matters when an enablement-only commit or squash merge changes the source identity.
The publisher checks the producer workflow, repository, manual trigger, successful conclusion,
main branch, and exact commit. PR artifacts remain available for review and are excluded from
the publishing path. The publishing job downloads the approved archives without rebuilding.
It repeats the release allowlist and both approved hash checks before publishing on a GitHub-hosted runner. Supply the intended
authentication mode, one package, the successful candidate run ID and its approved SHA-256 and SHA-512
to **Publish one reviewed npm archive**. Approve the environment job against that selection.

Direct can be released independently. Release durable before its exact matching PostgreSQL
adapter. The adapter release checks the public peer's integrity. The publish job verifies registry
integrity and the selected dist-tag after download. It uses `npm audit signatures --json
--include-attestations` to verify the registry signatures and obtain the verified bundles. The
release policy requires one SLSA v1 provenance statement for the exact npm package, version,
and approved tarball SHA-512. It checks the expected repository, protected main ref, release
commit and publishing workflow in the statement. Sigstore from the pinned npm CLI also verifies
the same bundle against the Fulcio OIDC issuer, workflow identity and authenticated certificate
claims for the repository, ref, commit, hosted runner and manual trigger.
npm may acknowledge the upload before both the version and the package listing appear.
The workflow polls the public registry for up to fifteen minutes after acknowledgement.
If either listing is still pending, verify it read-only before taking a release action.
For a failed or interrupted run, look up the exact registry version first. When bytes already
match, the workflow can verify the result without sending another publish. If bytes, tags, or
provenance disagree, stop for owner reconciliation. A successful package stays published if
another candidate fails. Close the release window after verification.

[GitHub environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) ·
[npm provenance](https://docs.npmjs.com/generating-provenance-statements/) ·
[npm audit signatures](https://docs.npmjs.com/cli/v11/commands/npm-audit/) ·
[Fulcio certificate extensions](https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md)

## Installation copy for after verified publication

The packaged READMEs include conditional installation instructions for their exact versions.
Activate the Direct snippet in the repository guide, GitHub Wiki Home/Installation, and website
SDK Overview and installation docs after Direct is verified in the registry.

```sh
npm install @vat-engine/sdk@0.1.0
```

Activate the durable snippet in those same channels after both alpha versions are verified.
Keep the PostgreSQL 18 prerequisites, application-owned storage
and strict-context limitations visible.

```sh
npm install @vat-engine/durable@0.1.0-alpha.3 @vat-engine/durable-postgres@0.1.0-alpha.3
```

Preserve the earlier archive qualification as historical evidence. Update publication status for
each package individually and retain the archive instructions while publication is pending.
