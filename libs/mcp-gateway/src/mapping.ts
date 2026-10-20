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
//
//   3c. ORGANIZATION-WIDE ONLY (feature 081, specs/20261002-second-brain-vault):
//      the two memory reads and the four incident memory reads span every
//      incident of the organization, so a session pinned to one incident is
//      refused, before the reader is touched.
//
//   3b. INCIDENT-SCOPED ONLY (20260906-204144-data-source-sdk) → a capability
//      flagged `incidentScopedOnly` is refused on an organization-scoped
//      session, between the write gate and reference resolution, before the
//      reader is touched.

import { parseBrainChangesArgs, parseBrainIndexArgs, parseBrainReadArgs, parseBrainSearchArgs } from './brain';
import {
  INCIDENT_SCOPED_MEMORY_REFUSAL,
  NO_CLOSED_MESSAGE,
  parseClosedListArgs,
  parseTopicArg,
} from './closed-list';
import {
  AMBIGUOUS_MESSAGE,
  CHOOSE_MESSAGE,
  NOT_FOUND_MESSAGE,
  NO_ONGOING_MESSAGE,
  parseIncidentReference,
  resolveIncidentReference,
} from './incident-ref';
import { maskRawIdentifiers, serializeToolResult, serializeToolMeta } from './redact';
import { UI_CANVAS_URI, UI_INCIDENTS_URI, UI_META_KEYS, UI_ROOM_URI } from './ui-resource';
import { PRESENTATION_RULES, isKnownTool, isReadOnlyTool, toolByName } from './tools';
import type {
  IncidentCanvasView,
  IncidentsFrameView,
  IncidentReader,
  RoomFrameView,
  ResolvedIncident,
  SessionScope,
  SignalQueryArgs,
  ToolResult,
} from './types';
import { catalogForAgents } from '@landfall/widget-catalog';

/** Build the standard MCP text-content result from a JSON-serializable view. */
/**
 * The incident's cards, or undefined. Never throws into the tool: a reader without a
 * canvas, or a canvas that fails to resolve, means the responder gets the text they
 * always got rather than an error where an answer used to be.
 */
async function readCanvas(
  reader: IncidentReader,
  scope: SessionScope,
  incident: ResolvedIncident,
): Promise<IncidentCanvasView | undefined> {
  if (typeof reader.canvas !== 'function') return undefined;
  try {
    const view = await reader.canvas(scope, incident);
    return view.widgets.length ? view : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Attach a frame's payload to a result's `_meta` for a host that renders MCP Apps.
 *
 * The payload goes through `serializeToolMeta`, the same gate every other result
 * passes: masked, redacted, asserted. The first draft of the canvas feature proposed
 * the envelope precisely BECAUSE it sits outside the text serializer, which would have
 * made the widget payload the one thing in this connector to skip redaction.
 *
 * `content` is untouched: a host that ignores `_meta` sees exactly the text it always did.
 */
function withFrame(result: ToolResult, resourceUri: string, metaKey: string, payload: unknown): ToolResult {
  return {
    ...result,
    _meta: {
      ui: { resourceUri },
      [metaKey]: serializeToolMeta(payload),
    },
  };
}

/**
 * The canvas, named the way the rest of the connector names an incident
 * (specs/20261008-150000-edge-components, review finding 3). The frame's Refresh sends
 * `get_incident_status {incident}` with exactly this string, and `incident-ref.ts`
 * resolves a display id, a number or a phrase, never a UUID; so the display id is the
 * one form that both survives redaction and resolves.
 */
function withUi(result: ToolResult, canvas: IncidentCanvasView, incident: ResolvedIncident): ToolResult {
  return withFrame(result, UI_CANVAS_URI, UI_META_KEYS.canvas, { ...canvas, incident: incident.ref.displayId });
}

/**
 * The link ingredients a frame may build an https link from: the server's own
 * configured web origin and the organization's slug. Never a path, never an id; the
 * frame validates both and assembles the URL itself (`bridge.ts`). Omitted when the
 * base is not https, so a frame never offers a link it would refuse to open.
 */
function linkIngredients(scope: SessionScope, webBaseUrl: string | undefined): { baseUrl?: string; slug?: string } {
  if (!webBaseUrl || !/^https:\/\/[^\s/]+/.test(webBaseUrl)) return {};
  return { baseUrl: webBaseUrl.replace(/\/+$/, ''), slug: scope.slug };
}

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

/** Fixed refusal text for an `incidentScopedOnly` capability on an
 * organization-scoped session (20260906-204144-data-source-sdk). */
export const INCIDENT_SCOPED_ONLY_REFUSAL = 'not permitted: incident-scoped session required';

/** Validate `query_signals` arguments purely, so the reader never re-validates. */
function parseSignalQueryArgs(args: unknown): { ok: true; args: SignalQueryArgs } | { ok: false; error: string } {
  const source = readString(args, 'source');
  const operation = readString(args, 'operation');
  if (!source || !operation) return { ok: false, error: 'query_signals needs a source and an operation (see get_signal_catalog)' };
  const record = args as Record<string, unknown>;
  const params = record['params'];
  if (params !== undefined && (params === null || typeof params !== 'object' || Array.isArray(params))) {
    return { ok: false, error: 'query_signals params must be an object' };
  }
  const connection = readString(args, 'connection');
  const account = readString(args, 'account');
  return {
    ok: true,
    args: {
      source: source.trim().slice(0, 100),
      operation: operation.trim().slice(0, 100),
      ...(params ? { params: params as Record<string, unknown> } : {}),
      ...(connection ? { connection: connection.trim() } : {}),
      ...(account ? { account: account.trim() } : {}),
    },
  };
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
  opts?: {
    chatgptCompat?: boolean;
    /** The web app's public origin, for the links a frame may build (FR-10). */
    webBaseUrl?: string;
    /** specs/20261017-business-impact-v2: whether `get_business_status` exists in this deployment. */
    businessImpact?: boolean;
  },
): Promise<ToolResult> {
  // (1) Catalog gate — every unknown name and every local-bridge write name.
  const tool = toolByName(name);
  if (!isKnownTool(name) || !tool) {
    return err(`unknown tool: ${sanitizeToolName(name)}`);
  }
  // A tool that exists only while business impact is on is unknown, not refused, while it is off.
  if (name === 'get_business_status' && !opts?.businessImpact) {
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

  // (3b) 20260906-204144-data-source-sdk: the signal tools answer for ONE
  //      incident's grant; an organization-scoped session has none to answer
  //      under, so it is refused here, before any reader call.
  if (tool.incidentScopedOnly && typeof scope.incidentScope !== 'object') {
    return err(INCIDENT_SCOPED_ONLY_REFUSAL);
  }

  // Feature 20260904-130050: static catalog read, no reader, no incident.
  if (name === 'describe_widget_types') {
    return ok({ types: catalogForAgents() });
  }

  if (name === 'list_incidents') {
    const incidents = await reader.listOngoing(scope);
    const text = incidents.length === 0 ? ok({ incidents: [], note: NO_ONGOING_MESSAGE }) : ok({ incidents });
    // specs/20261008-150000-edge-components (FR-10): the switchboard frame. Attached
    // even when nothing is ongoing, because a host renders the frame for every call
    // of a tool that declares one, and "nothing is on fire" is an answer worth drawing.
    const frame: IncidentsFrameView = {
      org: scope.orgName,
      incidents,
      ...linkIngredients(scope, opts?.webBaseUrl),
    };
    return withFrame(text, UI_INCIDENTS_URI, UI_META_KEYS.incidents, frame);
  }

  // Feature 081 (US1): incident-less, like list_incidents. The window is
  // validated HERE, purely, so the reader never re-validates (data-model).
  if (name === 'list_closed_incidents') {
    const parsed = parseClosedListArgs(args, new Date().toISOString());
    if (!parsed.ok) return err(parsed.error);
    const view = await reader.listClosed(scope, parsed.request);
    return view.incidents.length === 0 && !view.note
      ? ok({ ...view, note: NO_CLOSED_MESSAGE })
      : ok(view);
  }

  // Feature 081 (US2): org-wide reads. An incident-scoped grant is refused
  // BEFORE the reader is touched — a filtered-empty result would be an
  // existence oracle for other incidents (research D5); the pinned grant's
  // memory view remains the incident-anchored get_org_history.
  // specs/20261017-business-impact-v2: organization-wide, so an incident-scoped grant is refused before the reader
  // is touched, for the same reason as the memory reads: it spans every open incident of the organization.
  if (name === 'get_business_status') {
    if (typeof scope.incidentScope === 'object') return err(INCIDENT_SCOPED_MEMORY_REFUSAL);
    return ok(await reader.businessStatus(scope));
  }

  if (name === 'query_org_memory' || name === 'get_org_memory_summary') {
    if (typeof scope.incidentScope === 'object') return err(INCIDENT_SCOPED_MEMORY_REFUSAL);
    if (name === 'get_org_memory_summary') return ok(await reader.memoryOverview(scope));
    const topic = parseTopicArg(args);
    if (!topic.ok) return err(topic.error);
    return ok(await reader.queryMemory(scope, topic.topic));
  }

  // specs/20261002-second-brain-vault: incident memory's pages. Org-wide
  // reads, so an incident-scoped grant is refused BEFORE the reader is
  // touched, with the same fixed text as the two memory reads above and for
  // the same reason: incident memory spans every incident of the organization, and
  // a grant pinned to one incident was given no view of the others. Arguments
  // are validated purely, also before the reader. What comes back was
  // rendered with internal ids omitted; it goes through `ok()` like every
  // other result, which asserts that and repairs nothing.
  if (name === 'brain_index' || name === 'brain_search' || name === 'brain_read' || name === 'brain_recent_changes') {
    if (typeof scope.incidentScope === 'object') return err(INCIDENT_SCOPED_MEMORY_REFUSAL);
    if (name === 'brain_index') {
      const parsed = parseBrainIndexArgs(args);
      if (!parsed.ok) return err(parsed.error);
      return ok(await reader.brainIndex(scope, { folder: parsed.folder, limit: parsed.limit, offset: parsed.offset }));
    }
    if (name === 'brain_search') {
      const parsed = parseBrainSearchArgs(args);
      if (!parsed.ok) return err(parsed.error);
      return ok(await reader.brainSearch(scope, parsed.query, parsed.limit));
    }
    if (name === 'brain_read') {
      const parsed = parseBrainReadArgs(args);
      if (!parsed.ok) return err(parsed.error);
      // A path that names no page is an ANSWER (`found: false` with the
      // nearest pages), not an error: the client's next step is to pick one.
      return ok(await reader.brainRead(scope, parsed.path, { offset: parsed.offset, maxChars: parsed.maxChars }));
    }
    const parsed = parseBrainChangesArgs(args);
    if (!parsed.ok) return err(parsed.error);
    return ok(await reader.brainRecentChanges(scope, parsed.limit));
  }

  if (name === 'search') {
    // An alias over incident lookup + the memory topic query — exposes nothing
    // the named capabilities do not already expose (research D14/D7). Results
    // are labeled by kind; the memory half exists only for org-wide grants,
    // for the same non-oracle reason as the named memory capabilities.
    const raw = readString(args, 'query');
    const query = parseIncidentReference(raw);
    const rows = await reader.lookup(scope, query);
    const pinned = typeof scope.incidentScope === 'object' ? scope.incidentScope.incidentId : null;
    const visible = pinned ? rows.filter((c) => c.incidentId === pinned) : rows;
    const incidentResults = visible.map((c) => ({
      kind: 'incident' as const,
      incident: c.ref.displayId,
      title: c.ref.title,
      lifecycle: c.lifecycle,
    }));
    const memoryResults =
      pinned === null && typeof raw === 'string' && raw.trim().length >= 2
        ? (await reader.queryMemory(scope, raw.trim().slice(0, 200))).entries.map((e) => ({
            kind: 'memory' as const,
            subjectKey: e.subjectKey,
            title: e.title,
            summary: e.summary,
            confidence: e.confidence,
            sourceIncidents: e.sourceIncidents,
          }))
        : [];
    return ok({ results: [...incidentResults, ...memoryResults] });
  }

  // 20260906-204144-data-source-sdk: `query_signals` arguments are validated
  // purely, BEFORE resolution, so a malformed call touches no reader at all
  // (the same order `list_closed_incidents` uses for its window).
  const signalQuery = name === 'query_signals' ? parseSignalQueryArgs(args) : undefined;
  if (signalQuery && !signalQuery.ok) return err(signalQuery.error);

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
    case 'get_incident_status': {
      const view = { ...(await reader.status(scope, incident)), ...assumedNote };
      // 20260921-160000: the incident's cards ride ALONGSIDE the text, never instead
      // of it. `ok()` below produces exactly the content it always did, byte for byte,
      // which is what makes a host that does not implement the UI extension see
      // today's answer unchanged. A canvas that cannot be read is simply absent.
      const canvas = await readCanvas(reader, scope, incident);
      return canvas ? withUi(ok(view), canvas, incident) : ok(view);
    }
    case 'get_room': {
      const view = { ...(await reader.room(scope, incident)), ...assumedNote };
      const frame: RoomFrameView = { ...view, ...linkIngredients(scope, opts?.webBaseUrl) };
      return withFrame(ok(view), UI_ROOM_URI, UI_META_KEYS.room, frame);
    }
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
    // 20260906-204144-data-source-sdk (T026): provider payloads are DATA and
    // may carry UUID-shaped strings of their own (request ids in log lines);
    // they are masked rather than failing the read. See `maskRawIdentifiers`.
    case 'get_signal_catalog':
      return ok({ ...maskRawIdentifiers(await reader.signalCatalog(scope, incident)), ...assumedNote });
    case 'query_signals': {
      /* istanbul ignore next: parsed above; the guard keeps the narrowing honest. */
      if (!signalQuery || !signalQuery.ok) return err('query_signals needs a source and an operation (see get_signal_catalog)');
      const view = await reader.querySignals(scope, incident, signalQuery.args);
      if ('refused' in view) return err(`not permitted: ${view.detail ?? view.reason}`);
      return ok({ ...maskRawIdentifiers(view), ...assumedNote });
    }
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
