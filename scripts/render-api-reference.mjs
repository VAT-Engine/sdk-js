import assert from "node:assert/strict";

const code = (value) => "`" + value + "`";
const inline = (value = "") => value.trim().replace(/\s+/gu, " ").replaceAll("|", "&#124;");
const presence = (required) => required ? "Required" : "Optional";
const auth = { anonymous: "Anonymous", api_key: "API key", claim_token: "Registration claim token" };

export function readCoreExamples(text) {
  return JSON.parse(text, (_key, value, context) =>
    typeof value === "number" && !Number.isSafeInteger(value) && /^-?\d+$/u.test(context.source)
      ? BigInt(context.source)
      : value);
}

function literal(value, indent = "") {
  if (typeof value === "bigint") return value + "n";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const nested = indent + "  ";
  const array = Array.isArray(value);
  const entries = Object.entries(value).map(([key, child]) =>
    nested + (array ? "" : JSON.stringify(key) + ": ") + literal(child, nested));
  if (entries.length === 0) return array ? "[]" : "{}";
  return (array ? "[" : "{") + "\n" + entries.join(",\n") + ",\n" + indent + (array ? "]" : "}");
}

export function renderApiReference({ spec, dereference, catalog, groups, examples }) {
  const operationNames = groups.flatMap(([, entries]) => entries.map(({ operation }) => operation));
  assert.deepEqual(operationNames.sort(), Object.keys(examples).sort(), "Every operation needs one example");
  assert.equal(new Set(groups.flatMap(([group, entries]) =>
    entries.map(({ member }) => `${group}.${member}`))).size, operationNames.length);

  function type(value, request) {
    const schema = dereference(value);
    const branches = schema.allOf ?? schema.oneOf ?? schema.anyOf;
    let name;
    if (schema.enum) name = schema.enum.map((item) => JSON.stringify(String(item))).join(" / ");
    else if (branches) name = branches.map((part) => type(part, request)).join(schema.allOf ? " & " : " / ");
    else if (schema.type === "array") name = `array of ${type(schema.items, request)}`;
    else if (schema.format === "int64") name = request ? "bigint or safe integer number" : "bigint";
    else if (schema.format === "binary") name = "Uint8Array";
    else if (value.$ref) name = value.$ref.split("/").at(-1);
    else name = [schema.type ?? "JSON value", schema.format].filter(Boolean).join(" / ");
    return schema.nullable ? name + " or null" : name;
  }

  function fieldRows(value, prefix = "", seen = []) {
    if (seen.includes(value)) return [];
    const schema = dereference(value);
    const next = [...seen, value];
    return [
      ...Object.entries(schema.properties ?? {}).flatMap(([name, field]) => {
        const path = prefix + name;
        const resolved = dereference(field);
        return [
          [code(path), presence(schema.required?.includes(name)), code(type(field, true)),
            inline(field.description ?? resolved.description) || "See linked schema."],
          ...fieldRows(resolved, path + ".", next),
        ];
      }),
      ...(schema.items ? fieldRows(schema.items, prefix.replace(/\.$/u, "") + "[].", next) : []),
      ...(schema.allOf ?? []).flatMap((part) => fieldRows(part, prefix, next)),
    ];
  }

  function fields(value) {
    const schema = dereference(value);
    return [
      ...Object.entries(schema.properties ?? {}).map(([name, property]) =>
        code(name) + " (" + code(type(property, false)) + (schema.required?.includes(name) ? "" : ", optional") + ")"),
      ...(schema.allOf ?? []).flatMap(fields),
    ];
  }

  function document(group, { operation, member }) {
    const [verb, path] = operation.split(" ");
    const item = spec.paths[path];
    const definition = item[verb.toLowerCase()];
    const detail = catalog[operation];
    const name = group + "." + member;
    const parameters = [...(item.parameters ?? []), ...(definition.parameters ?? [])]
      .map((parameter) => dereference(parameter))
      .map(({ in: location, name, schema, description, required }) => [
        code((location === "header" ? "headers" : location) + "." + name), presence(required),
        code(type(schema, true)), inline(description) || "See linked schema.",
      ]);
    const body = dereference(definition.requestBody ?? {});
    const requestRows = Object.entries(body.content ?? {}).flatMap(([media, { schema }]) => [
      [code("body"), presence(body.required), code(type(schema, true)), media],
      ...fieldRows(schema, "body."),
    ]);
    const responses = Object.entries(definition.responses).map(([status, value]) => {
      const response = dereference(value);
      const success = /^2\d{2}$/u.test(status);
      const payload = Object.entries(response.content ?? {}).map(([media, { schema }]) => {
        const isBytes = detail.responses[status].media[media] === "bytes";
        const shape = success && !isBytes ? fields(schema).join(", ") : "";
        return code(media) + " " + code(isBytes ? "Uint8Array" : type(schema, false)) + (shape ? " · " + shape : "");
      });
      return "| " + [code(status), inline(response.description), payload.join("<br>") || "—",
        Object.keys(response.headers ?? {}).map(code).join(", ") || "—"].join(" | ") + " |";
    });
    return [
      "### `" + name + "`",
      "",
      "**Route:** " + code(operation),
      "",
      definition.summary + ".",
      ...(definition.description ? ["", definition.description.trim()] : []),
      "",
      "- Authentication: " + auth[detail.authentication] + ". Scopes: " + (detail.scopes.map(code).join(", ") || "none") + ".",
      "- Data environments: " + (detail.environments?.join(", ") ?? "no data-environment requirement") + ".",
      "- Effect: " + detail.effects,
      "- Retry classification: " + code(detail.retryClass) + ". Server context assertion: " + (detail.contextAssertion ? "supported" : "unavailable") + ".",
      "- Types: " + code("ApiInput<" + JSON.stringify(name) + ">") + " and " + code("ApiResult<" + JSON.stringify(name) + ">") + ".",
      "",
      ...(parameters.length + requestRows.length > 0 ? [
        "| Input field | Presence | Type | Notes |",
        "| --- | --- | --- | --- |",
        ...[...parameters, ...requestRows].map((row) => "| " + row.join(" | ") + " |"),
      ] : ["This operation has no API parameters or request body."]),
      "",
      "```ts",
      "const result = await client." + name + "(" + literal(examples[operation]) + ");",
      "```",
      "",
      "| HTTP status | Meaning | Media and result | Contract headers |",
      "| --- | --- | --- | --- |",
      ...responses,
      "",
    ];
  }

  const reference = [
    "# CORE method reference",
    "",
    "Generated from the pinned public CORE contract, operation catalog and JS method map. Run `npm run generate` from the SDK checkout.",
    "",
    `All ${operationNames.length} methods in ${groups.length} modules. The examples use synthetic inputs and an existing \`VatClient\`. Replace example identifiers with records from the same account, data environment and deployment. A valid request shape still requires the stated business evidence and authority.`,
    "",
    "Per-call controls are `signal`, `timeoutMs` and `deadlineMs`. Set `maxResponseBytes` as a constructor option on `createVatClient()` or `createHttpTransport()`. The limit applies after HTTP decompression and accepts positive integer byte counts up to 128 MiB. The default is 16 MiB. Configure `retry` on `createVatClient()`.",
    "",
    "Strict context protection supplies `X-VAT-Expected-Context` automatically for protected requests. Leave that header out of call options in strict mode.",
    "",
    "Binary and CSV responses expose `kind: \"bytes\"` and `data: Uint8Array`. Structured JSON responses expose `kind: \"json\"` and typed `data`. Pass the original attachment response to `prepareDownload()` to obtain its original artifact in the prepared download's `bytes` property.",
    "",
    "Response `metadata` carries HTTP status, request ID, data environment, rate limits, Retry-After and selected content headers when available. HTTP failures raise `VatTransportError`. Uncertain writes can raise `UnknownOutcomeError`.",
    "",
    "[Setup and security](GUIDE.md) · [Business examples and prerequisites](WORKFLOWS.md) · [OpenAPI schemas](../contract/openapi.yaml) · [Operation catalog](../contract/operations.json)",
    "",
    ...groups.map(([group, entries]) => "- [" + group + "](#" + group.toLowerCase() + ") · " + entries.length + " methods"),
    "",
    ...groups.flatMap(([group, entries]) => ["## " + group, "", ...entries.flatMap((entry) => document(group, entry))]),
  ].join("\n");

  const exampleModule = [
    "// Generated by npm run generate. Source: examples/core-inputs.json.",
    'import type { ApiMethodName, VatClient } from "@vat-engine/sdk";',
    "",
    "export const coreExamples = {",
    ...groups.flatMap(([group, entries]) => entries.map(({ member, operation }) => {
      const name = group + "." + member;
      return "  " + JSON.stringify(name) + ": (client: VatClient) => client." + name + "(" +
        literal(examples[operation], "  ") + "),";
    })),
    "} satisfies Record<ApiMethodName, (client: VatClient) => Promise<unknown>>;",
    "",
  ].join("\n");
  return { reference, exampleModule };
}
