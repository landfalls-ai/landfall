// payload-codec.ts — DriverEvent.payload <-> the wire's payload_json string
// (research.md R3, an Opus-review correction: the first draft used
// google.protobuf.Struct, whose own rationale turned out factually wrong —
// Struct is not cheaper than one JSON.stringify, and is lossy for arbitrary
// JS values a payload may legitimately contain: a Date-shaped ISO string
// survives fine as a string, but Struct itself cannot represent `undefined`
// keys, and coerces every number to a double).

/** `DriverEvent.payload` -> the wire's `payload_json` field. */
export function encodePayload(payload: Record<string, unknown>): string {
  return JSON.stringify(payload);
}

/** The wire's `payload_json` field -> `DriverEvent.payload`. An empty/absent
 * string decodes to `{}`, matching `DriverEvent.payload`'s own "always an
 * object, never undefined" contract (types.ts). */
export function decodePayload(json: string | undefined): Record<string, unknown> {
  if (!json) return {};
  const parsed: unknown = JSON.parse(json);
  return (parsed ?? {}) as Record<string, unknown>;
}
