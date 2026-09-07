// guards.mjs — the capability-scope guards for the Diagnosis Agent tools
// (feature 004, the prompt-injection defense). PURE: no Strands/model/zod
// dependency, so they are the security-critical unit and are testable under
// `node --test` in the merge gate. The invariant they enforce: scope + tenant
// come from the trusted RunContext, NEVER from model input, and any read outside
// the incident's scope is denied — no injected instruction can widen it.
//
// Feature 079 (issue #1156): the scope is a per-source CAPABILITY CATALOG —
// `ctx.scope.capabilities` is a list of `{ source, connectionId?, accountId?,
// label?, operations: [{ operation, description, params }] }` entries, one per
// configured (source, connection [, member account]). The guards enforce the
// source↔operation PAIRING: an operation is in scope only for a source that
// actually advertises it. This is STRICTLY TIGHTER than the flat
// `sources`/`operations` union it replaces, which allowed one source's verb to
// be aimed at another source (verified live on incident 019fe856-…:
// `canDiscover('coralogix', 'listMetrics')` passed the old guard and died
// inside the plugin, and the model's subsequent Coralogix-shaped guess was then
// denied — a whole investigation lost to vocabulary the guard could not check).
// A scope without `capabilities` refuses everything — absent is fail-closed,
// never the old weak check.

/** True when some capability for `source` advertises `operation`. Pairing is
 * per SOURCE across all of that source's connections' capabilities.
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} source @param {string} operation */
function pairedCapability(ctx, source, operation) {
  return (ctx.scope.capabilities ?? []).some(
    (c) => c.source === source && c.operations.some((o) => o.operation === operation),
  );
}

/** A (source, operation, resource) read is allowed only if the source itself
 * advertises the operation AND the resource is in scope.
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} source @param {string} operation @param {string} resource */
export function inScope(ctx, source, operation, resource) {
  return pairedCapability(ctx, source, operation) && ctx.scope.resources.includes(resource);
}

/** A finding/widget/evidence resource must be one the run is scoped to (provenance).
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} resource */
export function isScopedResource(ctx, resource) {
  return ctx.scope.resources.includes(resource);
}

/**
 * Discovery (list metrics / describe log groups / cloudtrail) is allowed by
 * (source, operation) ONLY — feature 013. Discovery ENUMERATES what exists, so it
 * must NOT require a pre-listed resource (that would defeat agnosticism). It stays
 * read-only and scoped to a connected source + an operation THAT SOURCE advertises
 * (079); the data returned is RAW and is never normalized (owner directive).
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} source @param {string} operation
 */
export function canDiscover(ctx, source, operation) {
  return pairedCapability(ctx, source, operation);
}

/**
 * 20260906-204144-data-source-sdk (T035): discovery by KIND. The kind-based discovery
 * tools (`discover_metrics`, `discover_log_groups`) name no provider operation, so the
 * name-based guard above cannot answer for them; this one allows discovery for a source
 * when ANY capability entry for that source advertises an operation of that kind
 * (`kind` is declared by the plugin on each descriptor, research R1). Same posture as
 * `canDiscover`: scope comes from the trusted RunContext, a source the organization has
 * not connected has no capability entry, and absent `capabilities` refuses everything.
 * @param {import('./ports.d.mts').AgentContext} ctx @param {string} source @param {'metrics' | 'logs' | 'changes' | 'chat'} kind
 */
export function canDiscoverKind(ctx, source, kind) {
  return (ctx.scope.capabilities ?? []).some(
    (c) => c.source === source && c.operations.some((o) => o.kind === kind),
  );
}
