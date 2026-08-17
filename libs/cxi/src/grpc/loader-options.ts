// loader-options.ts — the @grpc/proto-loader options CXI-2's client AND server
// both apply identically (research.md R6, an Opus review finding: without
// this, casing/int64 handling defaults to a shape neither side actually
// wants and the conformance suite's numeric comparisons would silently
// compare lexicographic strings instead of numbers).
import type { Options } from '@grpc/proto-loader';

/**
 * `keepCase: true` — the snake_case field names in cxi.proto (`tenant_id`,
 * `payload_json`, ...) ARE the JS property names on both sides; the codec
 * modules in this directory translate to/from ContextDriver's own camelCase
 * TypeScript shapes explicitly, once, in one shared place — never relying on
 * @grpc/proto-loader's own camelCase auto-conversion, which would otherwise
 * silently disagree with a hand-written .d.ts if the two ever drifted.
 *
 * `longs: Number` — every `int64` field (seq, expectedSeq, sinceSeq, version,
 * freshnessMs, ttlMs, lastActiveMs) arrives as a plain JS `number`, not a
 * `Long` object or string. This is a real precision trade-off (values beyond
 * 2^53 would lose precision) that is accepted deliberately: every one of
 * those fields is a sequence number, a millisecond timestamp, or a duration —
 * none of which this codebase's own scale ever approaches that ceiling.
 *
 * `enums: String`, `defaults: true`, `oneofs: true` — standard, safe
 * defaults matching what the rest of this codebase's proto-adjacent tooling
 * (none yet, but @grpc/proto-loader's own documented recommended settings)
 * expects.
 */
export const CXI_PROTO_LOADER_OPTIONS: Options = {
  keepCase: true,
  longs: Number,
  enums: String,
  defaults: true,
  oneofs: true,
};
