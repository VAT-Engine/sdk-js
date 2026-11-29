import { Buffer } from "node:buffer";

function canonical(value) {
  if (value === null || typeof value !== "object" || JSON.isRawJSON(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return "{" + keys.map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

export function fixtureWireV2(text) {
  const { original_supply_event_id: original, ...body } = JSON.parse(text, (_key, value, token) =>
    typeof value === "number" ? JSON.rawJSON(token.source) : value);
  const serialized = canonical(body);
  return original === undefined ? serialized :
    serialized.slice(0, -1) + ',"original_supply_event_id":' + JSON.stringify(original) + "}";
}
