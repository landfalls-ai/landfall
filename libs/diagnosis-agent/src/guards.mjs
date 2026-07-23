// guards.mjs — the capability-scope guards for the Diagnosis Agent tools
// (feature 004, the prompt-injection defense). PURE: no Strands/model/zod
// dependency, so they are the security-critical unit and are testable under
// `node --test` in the merge gate. The invariant they enforce: scope + tenant
// come from the trusted RunContext, NEVER from model input, and any read outside
// the incident's scope is denied — no injected instruction can widen it.

/** A (source, operation, resource) read is allowed only if all three are in scope. */
export function inScope(ctx, source, operation, resource) {
  return (
    ctx.scope.sources.includes(source) &&
    ctx.scope.operations.includes(operation) &&
    ctx.scope.resources.includes(resource)
  );
}

/** A finding/widget/evidence resource must be one the run is scoped to (provenance). */
export function isScopedResource(ctx, resource) {
  return ctx.scope.resources.includes(resource);
}

/**
 * Discovery (list metrics / describe log groups / cloudtrail) is allowed by
 * (source, operation) ONLY — feature 013. Discovery ENUMERATES what exists, so it
 * must NOT require a pre-listed resource (that would defeat agnosticism). It stays
 * read-only and scoped to a connected source + an allowed discovery operation; the
 * data returned is RAW and is never normalized (owner directive).
 */
export function canDiscover(ctx, source, operation) {
  return ctx.scope.sources.includes(source) && ctx.scope.operations.includes(operation);
}
