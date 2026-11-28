# Security policy

Report suspected SDK vulnerabilities through GitHub private vulnerability reporting. Include the affected revision and Node.js version, the affected behavior and a minimal example using synthetic data. Redact credentials, context identifiers and customer data. [Report a vulnerability privately](https://github.com/VAT-Engine/sdk-js/security/advisories/new)

The current direct HTTP candidate is available for review. Supported releases and runtime versions will be tracked in the changelog and support matrix. [Changelog](CHANGELOG.md) · [Support matrix](README.md#support-matrix)

Use the SDK in a trusted server process, store credentials in server-side configuration and use the smallest API scope that permits the operation. Treat server error details and raw response metadata as sensitive.
