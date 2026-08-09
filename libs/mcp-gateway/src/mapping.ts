// mapping.ts — the pure capability dispatcher (feature 042, absorbing 030).
//
// The single seam where an MCP tool call becomes a read against the platform's
// authoritative surfaces. Deliberately total and side-effect-free — the injected
// {@link IncidentReader} performs the actual I/O under RLS in core-api — so
// every safety invariant is exhaustively unit-testable without a database.
//
// THE GATES, in order, and NONE of them may be reordered:
//
//   1. UNKNOWN NAME → refused before the reader is touched. Every write-capable
//      name from the local stdio bridge lands here (SC-007).
//   2. SCOPE → a capability whose `requiredScope` the grant lacks is refused,
//      and is not advertised in the first place (FR-036).
//   3. WRITE GATE → `isReadOnlyTool` is consulted separately from the scope
//      check, so a scope bug alone cannot make a write reachable.
//   4. INCIDENT-SCOPED SESSION → a connection pinned to one incident may reach
//      that incident and no other, even inside its own organization (FR-033).
//   5. REFERENCE RESOLUTION → ambiguity yields a disambiguation list, never a
//      guess (SC-018); a miss yields an answer identical whether or not the
//      incident exists elsewhere (FR-011).
//   6. SERIALIZATION → every result passes through `serializeToolResult`, which
//      redacts and then ASSERTS that no raw identifier or credential escaped.

import {
  AMBIGUOUS_MESSAGE,
  CHOOSE_MESSAGE,
  NOT_FOUND_MESSAGE,
  NO_ONGOING_MESSAGE,
  parseIncidentReference,
  resolveIncidentReference,
} from './incident-ref';
import { serializeToolResult } from './redact';
import { PRESENTATION_RULES, isKnownTool, isReadOnlyTool, toolByName } from './tools';
import type {
  IncidentReader,
  ResolvedIncident,
  SessionScope,
  ToolResult,
} from './types';

/** Build the standard MCP text-content result from a JSON-serializable view. */
function ok(view: unknown): ToolResult {
  const withRules =
    view && typeof view === 'object' && !Array.isArray(view)
      ? { ...(view as Record<string, unknown>), presentationRules: [...PRESENTATION_RULES] }
      : view;
  return { content: [{ type: 'text', text: serializeToolResult(withRules) }] };
}

/** An MCP error result. Fixed text — never leaks internal detail. */
function err(message: string, extra?: Record<string, unknown>): ToolResult {
  const body = extra ? { error: message, ...extra } : { error: message };
  return { content: [{ type: 'text', text: serializeToolResult(body) }], isError: true };
}

function readString(args: unknown, key: string): string | undefined {
  if (!args || typeof args !== 'object') return undefined;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
}

function readSinceSeq(args: unknown): number | undefined {
  if (!args || typeof args !== 'object') return undefined;
  const v = (args as Record<string, unknown>)['sinceSeq'];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

/** The `incident` argument, under whichever name this capability calls it. */
function incidentArgOf(name: string, args: unknown): string | undefined {
  if (name === 'fetch') return readString(args, 'id');
  if (name === 'search') return readString(args, 'query');
  return readString(args, 'incident');
}

/**
 * Resolve the `incident` argument to exactly one authorized incident, or to a
 * {@link ToolResult} explaining why not. Never guesses.
 */
async function resolveIncident(
  name: string,
  args: unknown,
  scope: SessionScope,
  reader: IncidentReader,
): Promise<{ incident: ResolvedIncident; assumed: boolean } | { refusal: ToolResult }> {
  const raw = incidentArgOf(name, args);
  const query = parseIncidentReference(raw);

  const candidates = await reader.lookup(scope, query);

  // (4) An incident-scoped connection may reach exactly one incident (FR-033).
  const pinned = typeof scope.incidentScope === 'object' ? scope.incidentScope.incidentId : null;
  const visible = pinned ? candidates.filter((c) => c.incidentId === pinned) : candidates;

  const resolution = resolveIncidentReference(query, visible);

  switch (resolution.kind) {
    case 'one':
      return { incident: resolution.incident, assumed: resolution.assumed === true };
    case 'not-found':
      // Identical whether or not the incident exists in another organization.
      return { refusal: err(NOT_FOUND_MESSAGE) };
    case 'no-ongoing':
      return { refusal: err(NO_ONGOING_MESSAGE) };
    case 'ambiguous':
      return { refusal: err(AMBIGUOUS_MESSAGE, { candidates: resolution.candidates }) };
    case 'choose':
      return { refusal: err(CHOOSE_MESSAGE, { candidates: resolution.candidates }) };
  }
}

/**
 * Dispatch one MCP tool call.
 *
 * `chatgptCompat` gates the two aliases; when it is false they are neither
 * advertised nor dispatchable, exactly like an unknown name.
 */
export async function dispatchTool(
  name: string,
  args: unknown,
  scope: SessionScope,
  reader: IncidentReader,
  opts?: { chatgptCompat?: boolean },
): Promise<ToolResult> {
  // (1) Catalog gate — every unknown name and every local-bridge write name.
  const tool = toolByName(name);
  if (!isKnownTool(name) || !tool) {
    return err(`unknown tool: ${sanitizeToolName(name)}`);
  }
  if (tool.alias && !opts?.chatgptCompat) {
    return err(`unknown tool: ${sanitizeToolName(name)}`);
  }

  // (2) Scope gate — default-deny.
  if (!scope.scopes.includes(tool.requiredScope)) {
    return err(`not permitted: this connection was not granted ${tool.requiredScope}`);
  }

  // (3) Write gate, checked SEPARATELY from the scope so that neither alone is
  //     load-bearing. `acknowledge_incident` is the one capability that may be
  //     both non-read-only and dispatchable, and only with `mcp:ack`.
  if (!isReadOnlyTool(name) && name !== 'acknowledge_incident') {
    return err(`not permitted: ${sanitizeToolName(name)} would change state`);
  }

  if (name === 'list_incidents') {
    const incidents = await reader.listOngoing(scope);
    return incidents.length === 0
      ? ok({ incidents: [], note: NO_ONGOING_MESSAGE })
      : ok({ incidents });
  }

  if (name === 'search') {
    // An alias over incident lookup — exposes nothing the named capabilities do
    // not already expose (research D14).
    const query = parseIncidentReference(readString(args, 'query'));
    const rows = await reader.lookup(scope, query);
    const pinned = typeof scope.incidentScope === 'object' ? scope.incidentScope.incidentId : null;
    const visible = pinned ? rows.filter((c) => c.incidentId === pinned) : rows;
    return ok({
      results: visible.map((c) => ({
        incident: c.ref.displayId,
        title: c.ref.title,
        lifecycle: c.lifecycle,
      })),
    });
  }

  // (4)+(5) Everything else names one incident.
  const resolved = await resolveIncident(name, args, scope, reader);
  if ('refusal' in resolved) return resolved.refusal;
  const { incident, assumed } = resolved;

  // FR-032: when the reference was omitted and one ongoing incident was used,
  // the response must SAY which incident it answered about.
  const assumedNote = assumed
    ? { answeredAbout: incident.ref.displayId, note: `Answering about ${incident.ref.displayId}, the only ongoing incident.` }
    : {};

  switch (name) {
    case 'get_incident_status':
      return ok({ ...(await reader.status(scope, incident)), ...assumedNote });
    case 'get_investigation_summary':
      return ok({ ...(await reader.summary(scope, incident)), ...assumedNote });
    case 'read_shared_context':
      return ok({
        ...(await reader.sharedContext(scope, incident, readSinceSeq(args))),
        ...assumedNote,
      });
    case 'get_manager_brief':
    case 'fetch':
      return ok({ ...(await reader.managerBrief(scope, incident)), ...assumedNote });
    case 'list_open_decisions':
      return ok({ ...(await reader.openDecisions(scope, incident)), ...assumedNote });
    case 'get_org_history':
      return ok({ ...(await reader.getOrgHistory(scope, incident)), ...assumedNote });
    case 'acknowledge_incident': {
      // Members only — a guest or an incident-scoped link participant may not
      // speak for leadership (FR-036).
      if (scope.kind !== 'member') {
        return err('not permitted: only organization members may acknowledge an incident');
      }
      const note = readString(args, 'note');
      return ok(await reader.acknowledge(scope, incident, note?.slice(0, 280)));
    }
  }

  /* istanbul ignore next — unreachable: the catalog gate above is exhaustive. */
  return err(`unknown tool: ${sanitizeToolName(name)}`);
}

/**
 * Echo a rejected tool name back safely. The name is attacker-supplied, is about
 * to be rendered by someone's assistant, and must not become a vehicle for
 * anything: bounded length, no control characters, no newlines.
 */
function sanitizeToolName(name: string): string {
  return String(name)
    .replace(/[^A-Za-z0-9_.:-]/g, '')
    .slice(0, 64);
}
