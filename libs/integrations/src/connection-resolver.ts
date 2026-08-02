// connection-resolver.ts — FR-023: a telemetry read MUST resolve to exactly one
// connection, deterministically, and MUST FAIL CLOSED on ambiguity.
//
// Pure: no I/O, no clock, total over its inputs. See
// specs/046-per-tenant-signal-integrations/contracts/connection-resolution.md
// for the nine-row truth table this implements, which the unit spec mirrors 1:1.
//
// The two rules that carry the whole requirement, and the reasoning behind them:
//
//   * TWO OR MORE connections with none named -> `ambiguous`. Never a guess. The
//     spec explicitly rejected a stored per-organization default, because a
//     stale default silently reads the wrong account — and FR-024 calls silently
//     reading the wrong AWS account "the worst outcome available here". There is
//     therefore no default-connection column to consult, and this function has
//     no arm that picks one.
//
//   * A REQUESTED id that does not exist -> `unknown-connection`, an ERROR, not
//     a fallback. This is what makes FR-039/SC-024 hold: a widget whose
//     connection was removed reports that plainly rather than being quietly
//     repointed at whatever account happens to remain.

import type { StoredIntegration } from './config-store';

/** The four — and only four — outcomes. There is deliberately no fifth,
 * "best-effort" arm; adding one would reintroduce exactly the silent
 * wrong-account read this design exists to prevent. */
export type ConnectionResolution =
  | { status: 'ok'; connectionId: string }
  | { status: 'not-configured'; integrationId: string }
  | { status: 'ambiguous'; integrationId: string; candidates: string[] }
  | { status: 'unknown-connection'; integrationId: string; requested: string };

/** The minimum a candidate connection must carry to be resolvable. */
export interface ConnectionCandidate {
  integrationId: string;
  connectionId: string;
  configured: boolean;
}

/** A one-line, human-readable reason for a non-`ok` resolution. Stable and
 * deterministic (candidates are sorted) so it can be asserted on and so an
 * operator reading a `partial` telemetry envelope learns which of the three
 * distinct failures they have — FR-004 requires `not-configured` in particular
 * to be distinguishable from "the provider is down". */
export function describeResolution(r: ConnectionResolution): string {
  switch (r.status) {
    case 'ok':
      return `connection ${r.connectionId}`;
    case 'not-configured':
      return `not-configured: no "${r.integrationId}" connection is configured for this organization`;
    case 'ambiguous':
      return `ambiguous: ${r.candidates.length} "${r.integrationId}" connections are configured (${r.candidates.join(', ')}) and the read named none — refusing to guess`;
    case 'unknown-connection':
      return `unknown-connection: no "${r.integrationId}" connection "${r.requested}" exists for this organization`;
  }
}

/**
 * Resolve the tenant's connections for ONE provider down to exactly one, or
 * refuse. `connections` may be in any order and may contain other providers'
 * rows — they are filtered out here so callers cannot forget to.
 */
export function resolveConnection(
  integrationId: string,
  connections: readonly ConnectionCandidate[],
  requestedId?: string,
): ConnectionResolution {
  const candidates = connections
    .filter((c) => c.integrationId === integrationId && c.configured)
    .map((c) => c.connectionId)
    .sort();

  // An explicit id always wins — and a MISSING requested id is an error, never a
  // fallback (FR-023). Checked before the count rules precisely so that a single
  // remaining connection cannot absorb a request for a different, deleted one.
  if (requestedId !== undefined) {
    return candidates.includes(requestedId)
      ? { status: 'ok', connectionId: requestedId }
      : { status: 'unknown-connection', integrationId, requested: requestedId };
  }

  if (candidates.length === 0) return { status: 'not-configured', integrationId };
  if (candidates.length === 1) return { status: 'ok', connectionId: candidates[0] };
  return { status: 'ambiguous', integrationId, candidates };
}

/** Convenience over `StoredIntegration[]`, the shape `ConfigStore.list()` returns. */
export function resolveFromStored(
  integrationId: string,
  stored: readonly StoredIntegration[],
  requestedId?: string,
): ConnectionResolution {
  return resolveConnection(integrationId, stored, requestedId);
}
