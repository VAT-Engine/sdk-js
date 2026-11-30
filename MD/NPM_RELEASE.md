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

These are owner steps for a later authorization.

1. Sign in to npm as the maintainer with 2FA. Confirm in npm account and organization settings
   that the `vat-engine` scope is assigned to the authorized organization and the releasing
   maintainer or team can create all three public packages. A public registry 404 confirms no
   public listing for a name and establishes neither ownership nor permission. If npm Support
   still controls the namespace request, obtain confirmation from Support first.
2. Check whether the owner can configure a Trusted Publisher for each name. npm's documented
   configuration lives in the settings of an existing package. Ask npm Support about
   pre-provisioning if these package settings are unavailable. Treat namespace allocation and
   any registry bootstrap as separate owner approvals.
3. If the owner chooses npm's staged bootstrap, use npm 11.20.0 on Node 26.13.1. Authorize the public
   `0.0.0-stage` placeholder first. From the verified archive directory, the owner can stage an
   exact tarball with `npm stage publish ./<archive>.tgz --access public --tag <approved-tag>`.
   Use `npm stage view <stage-id>` and `npm stage download <stage-id>` to confirm metadata and both
   hashes. First-time staging creates a public placeholder even before approval. Confirm with npm
   Support whether that placeholder exposes Trusted Publishing settings and how rejection handles
   the placeholder before relying on it for OIDC bootstrap. If manual staging is used, ordinary
   local staging does not establish GitHub workflow provenance. Keep the target pending until a
   supported provenance route is agreed. Stage-only access, direct OIDC publishing and approval
   with 2FA are distinct operations.
4. Configure each package's GitHub Trusted Publisher with organization `VAT-Engine`, repository
   `sdk-js`, workflow filename `npm-release.yml`, and environment `npm-release`. Enable direct
   publish only for the intended workflow. Keep long-lived npm credentials out of GitHub. npm
   requires the first successful publish for new trust configurations within its documented window.

[Scoped packages](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/) ·
[Staged Publishing](https://docs.npmjs.com/staged-publishing/) ·
[Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)

## Protected publication

The publishing job is disabled in this candidate. Enable it through a separately reviewed
change after authorization and namespace readiness. Configure GitHub environment `npm-release`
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
It repeats the release allowlist and both approved hash checks before using OIDC on a GitHub-hosted
runner. Pass one package, the successful candidate run ID, and its approved SHA-256 and SHA-512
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
