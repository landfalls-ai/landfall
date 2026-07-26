// mapping.ts — the pure tool dispatcher (feature 030). This is the single seam
// where an MCP tool call turns into a read against the platform's authoritative
// surfaces. It is deliberately total and side-effect-free (the injected
// `IncidentReader` performs the actual reads under RLS in core-api), so the
// safety invariants are exhaustively unit-testable without a database:
//
//   1. Any name that is NOT one of the four read tools is rejected as an
//      unknown tool BEFORE the reader is ever touched (proves no write/unknown
//      path is reachable — SC-003).
//   2. Args are validated against the tool's schema (a missing/invalid
//      incidentId is rejected).
//   3. An `incidentId` outside the caller's authorized set is denied WITHOUT
//      calling the reader (default-deny; zero cross-tenant leakage — SC-004).
//   4. The resulting view is passed through redact() before serialization
//      (no secret/raw-id leaks — SC-006).

import { isReadOnlyTool } from './tools';
import { redact } from './redact';
import type { IncidentReader, MobileSessionScope, ToolResult } from './types';

/** Build the standard MCP text-content result from a JSON-serializable view. */
function ok(view: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(redact(view)) }] };
}

/** Build an MCP error result (isError) — never leaks internal detail. */
function err(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** Read a required string `incidentId` from an args object, or `undefined`. */
function readIncidentId(args: unknown): string | undefined {
  if (!args || typeof args !== 'object') return undefined;
  const v = (args as Record<string, unknown>)['incidentId'];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Read an optional numeric `sinceSeq` from an args object. */
function readSinceSeq(args: unknown): number | undefined {
  if (!args || typeof args !== 'object') return undefined;
  const v = (args as Record<string, unknown>)['sinceSeq'];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

/**
 * Dispatch one MCP tool call. Rejects unknown/write tool names and out-of-scope
 * incident ids WITHOUT touching the reader; otherwise reads the projection and
 * returns a redacted text result. Pure w.r.t. its inputs (the reader is the
 * only I/O, injected by core-api).
 */
export async function dispatchTool(
  name: string,
  args: unknown,
  scope: MobileSessionScope,
  reader: IncidentReader,
): Promise<ToolResult> {
  // (1) Read-only gate: reject any non-catalog name before the reader is touched.
  if (!isReadOnlyTool(name)) {
    return err(`unknown tool: ${name}`);
  }

  if (name === 'list_incidents') {
    const incidents = await reader.listOngoing(scope);
    return ok({ incidents });
  }

  // (2) The remaining three tools require an authorized incidentId.
  const incidentId = readIncidentId(args);
  if (!incidentId) {
    return err('incidentId is required');
  }
  // (3) Tenant/authorization gate: default-deny an id outside the caller's set.
  if (!scope.authorizedIncidentIds.includes(incidentId)) {
    return err('incident not found or not authorized');
  }

  switch (name) {
    case 'get_incident_status':
      return ok(await reader.status(scope, incidentId));
    case 'get_investigation_summary':
      return ok(await reader.summary(scope, incidentId));
    case 'read_shared_context':
      return ok(await reader.sharedContext(scope, incidentId, readSinceSeq(args)));
  }
}
