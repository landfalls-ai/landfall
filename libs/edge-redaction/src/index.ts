// @landfall/edge-redaction — FR-009's local redaction layer.
//
// PURE TYPESCRIPT. No NestJS, no database, no transport, no runtime
// dependencies at all — deliberately, because this identical module runs in two
// places that could not be less alike: inside a notarized macOS bundle on a
// responder's laptop, before anything is written to disk (FR-009), and
// server-side inside `apps/core-api` when a post-incident record is served
// (FR-051). One ruleset, two enforcement points, no second implementation to
// drift.
//
// The single way out is `serializeCapture()`. See `serialize.ts` for why it
// mirrors `libs/mcp-gateway/src/redact.ts`'s idiom without calling its function.
export {
  redactText,
  redactAll,
  redactDeep,
  containsRedactionMarker,
  REDACTION_MARKER,
  type RedactionResult,
} from './redact';
export {
  serializeCapture,
  checkNoResidualSecrets,
  EdgeRedactionViolation,
  type CapturePolicyResult,
} from './serialize';
export {
  ALL_REDACTORS,
  PORTED_REDACTORS,
  GITLEAKS_REDACTORS,
  type Redactor,
} from './redactors';
export { GITLEAKS_RULES, type GitleaksRule } from './gitleaks.generated';
