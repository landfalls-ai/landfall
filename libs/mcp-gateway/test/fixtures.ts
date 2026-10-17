// fixtures.ts — shared builders for the pure-core specs. Deliberately explicit:
// every field a test cares about is set at the call site, so a test that passes
// is passing for the reason it says it is.
import type {
  AcknowledgementView,
  BrainChangesView,
  BrainFolderView,
  BrainIndexView,
  BrainPageMiss,
  BrainPageView,
  BrainSearchView,
  BriefCoverage,
  ClaimLike,
  ClosedIncidentListView,
  ClosedListRequest,
  IncidentCandidate,
  IncidentQuery,
  IncidentReader,
  IncidentStatusView,
  InvestigationSummaryView,
  ManagerBriefView,
  MemoryOverviewView,
  BusinessStatusConnectorView,
  MemoryTopicView,
  OngoingIncidentView,
  OpenDecisionsView,
  OrgMemoryBriefEntry,
  OwnershipView,
  ResolvedIncident,
  RoomView,
  SessionScope,
  SharedContextView,
  SignalCatalogView,
  SignalQueryArgs,
  SignalQueryRefusal,
  SignalQueryView,
} from '../src/types';
import type { BrainIndexRequest, BrainReadWindow } from '../src/brain';
import type { ConfidenceInputs } from '../src/confidence';
import type { BriefInput } from '../src/brief';
import { NOTHING_AWAITS } from '../src/brief';

export function scope(over: Partial<SessionScope> = {}): SessionScope {
  return {
    sub: 'user-1',
    displayName: 'Priya Nair',
    kind: 'member',
    tenantId: 'tenant-1',
    slug: 'acme',
    orgName: 'Acme',
    scopes: ['mcp:read'],
    grantId: 'grant-1',
    incidentScope: 'organization',
    ...over,
  };
}

export function candidate(
  number: number,
  title: string,
  lifecycle: IncidentCandidate['lifecycle'] = 'ongoing',
  org = 'Acme',
): IncidentCandidate {
  return {
    incidentId: `incident-${number}`,
    ref: { displayId: `${org} ${number}`, number, title },
    lifecycle,
  };
}

export function resolved(c: IncidentCandidate): ResolvedIncident {
  return { ref: c.ref, incidentId: c.incidentId, lifecycle: c.lifecycle };
}

export function claim(over: Partial<ClaimLike> & { seq: number }): ClaimLike {
  return {
    statement: 'Something was observed.',
    claimClass: 'observation',
    humanInChain: true,
    ...over,
  };
}

export function confidenceInputs(over: Partial<ConfidenceInputs> = {}): ConfidenceInputs {
  return {
    gateEnabled: true,
    admittedSeqs: new Set<number>(),
    quarantinedSeqs: new Set<number>(),
    verifiedSeqs: new Set<number>(),
    ...over,
  };
}

export const OWNERSHIP_EMPTY: OwnershipView = {
  engaged: [],
  expectedNotJoined: [],
  confidence: 'established',
  basis: 'recorded-fact',
};

export const COVERAGE: BriefCoverage = {
  window: 'since the incident opened',
  eventsConsidered: 12,
  truncated: false,
};

export function briefInput(over: Partial<BriefInput> = {}): BriefInput {
  return {
    incident: { displayId: 'Acme 42', number: 42, title: 'Checkout errors for EU customers' },
    lifecycle: 'ongoing',
    severity: 'sev-1',
    startedAt: '2026-07-31T14:02:11.000Z',
    lastUpdated: '2026-07-31T15:44:02.000Z',
    now: '2026-07-31T15:49:11.000Z',
    resolution: null,
    claims: [],
    confidence: confidenceInputs({ gateEnabled: false }),
    remediation: { proposedCount: 0, appliedExternallyCount: 0 },
    ownership: OWNERSHIP_EMPTY,
    pendingDecisions: [],
    coverage: COVERAGE,
    ...over,
  };
}

/**
 * A reader that records every call. Every method throws by default, so a test
 * asserting "the reader was never touched" is not merely asserting that a
 * particular method was not called — nothing can be reached without an explicit
 * override.
 */
export class SpyReader implements IncidentReader {
  calls: string[] = [];
  candidates: IncidentCandidate[] = [];

  constructor(over: Partial<IncidentReader> = {}, candidates: IncidentCandidate[] = []) {
    this.candidates = candidates;
    Object.assign(this, over);
  }

  async listOngoing(_s: SessionScope): Promise<OngoingIncidentView[]> {
    this.calls.push('listOngoing');
    return this.candidates
      .filter((c) => c.lifecycle === 'ongoing')
      .map((c) => ({
        incident: c.ref.displayId,
        title: c.ref.title,
        lifecycle: 'ongoing' as const,
        startedAt: '2026-07-31T14:02:11.000Z',
        elapsed: '1h 47m',
      }));
  }

  async lookup(_s: SessionScope, _q: IncidentQuery): Promise<IncidentCandidate[]> {
    this.calls.push('lookup');
    return this.candidates;
  }

  async status(_s: SessionScope, i: ResolvedIncident): Promise<IncidentStatusView> {
    this.calls.push('status');
    return {
      incident: i.ref.displayId,
      title: i.ref.title,
      lifecycle: i.lifecycle,
      openSuggestion: false,
      startedAt: '2026-07-31T14:02:11.000Z',
      elapsed: '1h 47m',
      lastUpdated: '2026-07-31T15:44:02.000Z',
    };
  }

  async summary(_s: SessionScope, i: ResolvedIncident): Promise<InvestigationSummaryView> {
    this.calls.push('summary');
    return {
      incident: i.ref.displayId,
      summary: 'Phase: investigating. 0 finding(s) so far.',
      findingsCount: 0,
      whosDoingWhat: [],
      lastUpdated: '2026-07-31T15:44:02.000Z',
    };
  }

  async sharedContext(_s: SessionScope, i: ResolvedIncident): Promise<SharedContextView> {
    this.calls.push('sharedContext');
    return {
      incident: i.ref.displayId,
      events: [],
      findings: [],
      proposedFixes: [],
      coverage: COVERAGE,
    };
  }

  async managerBrief(_s: SessionScope, i: ResolvedIncident): Promise<ManagerBriefView> {
    this.calls.push('managerBrief');
    return {
      incident: i.ref,
      severity: { value: 'sev-1', confidence: 'established', basis: 'recorded-fact' },
      lifecycle: { value: i.lifecycle, confidence: 'established', basis: 'recorded-fact' },
      startedAt: '2026-07-31T14:02:11.000Z',
      elapsed: '1h 47m',
      lastUpdated: '2026-07-31T15:44:02.000Z',
      impact: { unknown: true },
      containment: { state: 'unknown', confidence: 'established', basis: 'recorded-fact' },
      ownership: OWNERSHIP_EMPTY,
      pendingDecisions: [],
      workingTheories: [],
      unknowns: [],
      awaitingYourCorroboration: {
        claims: [],
        flaggedYourContext: [],
        omitted: 0,
        note: NOTHING_AWAITS,
        actionableIn: 'war-room',
      },
      stakeholderUpdate: 'We are investigating.',
      confidenceNote: 'note',
      coverage: COVERAGE,
      presentationRules: [],
    };
  }

  async openDecisions(_s: SessionScope, i: ResolvedIncident): Promise<OpenDecisionsView> {
    this.calls.push('openDecisions');
    return {
      incident: i.ref.displayId,
      pendingDecisions: [],
      ownership: OWNERSHIP_EMPTY,
      note: 'Nothing is currently waiting on a human decision.',
    };
  }

  /** Feature 054 — empty by default; nothing on record, never an error. */
  async room(_s: SessionScope, i: ResolvedIncident): Promise<RoomView> {
    this.calls.push('room');
    return {
      incident: i.ref.displayId,
      title: i.ref.title,
      lifecycle: i.lifecycle,
      status: 'investigating',
      phase: 'hypothesis formed',
      severity: 'SEV2',
      focus: { text: 'web-edge', by: 'Carol' },
      startedAt: '2026-07-31T14:02:11.000Z',
      elapsed: '42m',
      lastUpdated: '2026-07-31T14:44:02.000Z',
      established: [{ seq: 5, statement: 'The deploy correlates with the rise.', basis: 'admitted-claim' }],
      open: [{ seq: 9, statement: 'eu-west-1 peaks at 6%.', basis: 'staged-claim', whatWouldEstablishIt: 'A second responder.' }],
      people: [{ name: 'Carol', kind: 'member', presence: 'here' }],
      timeline: [],
      coverage: COVERAGE,
    };
  }

  async getOrgHistory(_s: SessionScope, _i: ResolvedIncident): Promise<{ entries: OrgMemoryBriefEntry[] }> {
    this.calls.push('getOrgHistory');
    return { entries: [] };
  }

  /** Feature 081 (US1) — closed candidates from the same fixture rows, folded
   * with a fixed close time so tests stay deterministic. */
  async listClosed(_s: SessionScope, request: ClosedListRequest): Promise<ClosedIncidentListView> {
    this.calls.push('listClosed');
    const incidents = this.candidates
      .filter((c) => c.lifecycle !== 'ongoing')
      .filter((c) => c.lifecycle !== 'archived' || request.includeArchived)
      .map((c) => ({
        incident: c.ref.displayId,
        title: c.ref.title,
        lifecycle: c.lifecycle as Exclude<IncidentCandidate['lifecycle'], 'ongoing'>,
        startedAt: '2026-07-31T14:02:11.000Z',
        closedAt: '2026-07-31T18:02:11.000Z',
        duration: '4h 0m',
        closureNote: 'Rolled back.',
      }));
    return { incidents, window: request.window };
  }

  /** Feature 081 (US2) — empty by default, honest note (FR-010). */
  async queryMemory(_s: SessionScope, topic: string): Promise<MemoryTopicView> {
    this.calls.push(`queryMemory:${topic}`);
    return { topic, entries: [], note: 'Nothing on record for this topic.' };
  }

  async memoryOverview(_s: SessionScope): Promise<MemoryOverviewView> {
    this.calls.push('memoryOverview');
    return { totalEntries: 0, bySubjectType: {}, byStatus: {}, mostRecentUpdateAt: null };
  }

  async businessStatus(_s: SessionScope): Promise<BusinessStatusConnectorView> {
    this.calls.push('businessStatus');
    return { openIncidents: 1, processes: [{ title: 'Checkout', state: 'affected', level: 'full outage', confidence: 'established', incidents: ['Acme 1'] }], note: 'n' };
  }

  // specs/20261002-second-brain-vault: a three-page brain. The reader renders
  // with ids omitted, so these fixtures carry none either.
  async brainIndex(_s: SessionScope, request: BrainIndexRequest): Promise<BrainIndexView | BrainFolderView> {
    const lesson = { path: 'lessons/Cache stampede follows a cold deploy.md', title: 'Cache stampede follows a cold deploy', kind: 'lesson', summary: 'A cold deploy empties the caches.' };
    if (request.folder) {
      this.calls.push(`brainIndex:${request.folder}:${request.limit}:${request.offset}`);
      const pages = request.folder === 'lessons' && request.offset === 0 ? [lesson] : [];
      return { generatedAt: '2026-10-02T16:00:00.000Z', folder: request.folder, count: request.folder === 'lessons' ? 1 : 0, offset: request.offset, pages, nextOffset: null, next: null };
    }
    this.calls.push('brainIndex');
    return {
      generatedAt: '2026-10-02T16:00:00.000Z',
      total: 2,
      top: [{ path: 'index.md', title: 'Index', kind: 'index', summary: 'Every page, one line each.' }],
      folders: [{ folder: 'lessons', count: 1, pages: [lesson], more: 0 }],
      next: 'To list a whole folder call brain_index with folder set to its name.',
    };
  }

  async brainSearch(_s: SessionScope, query: string, limit: number): Promise<BrainSearchView> {
    this.calls.push(`brainSearch:${query}:${limit}`);
    return {
      results: [
        { path: 'lessons/Cache stampede follows a cold deploy.md', title: 'Cache stampede follows a cold deploy', kind: 'lesson', summary: 'A cold deploy empties the caches.', snippet: '...cache hit rate fell to 3%...' },
      ],
    };
  }

  async brainRead(_s: SessionScope, path: string, window: BrainReadWindow): Promise<BrainPageView | BrainPageMiss> {
    this.calls.push(window.offset === 0 && window.maxChars === 40_000 ? `brainRead:${path}` : `brainRead:${path}:${window.offset}:${window.maxChars}`);
    if (!path.startsWith('lessons/Cache')) {
      return { found: false, nearest: [{ path: 'lessons/Cache stampede follows a cold deploy.md', title: 'Cache stampede follows a cold deploy' }] };
    }
    const markdown = '---\ntype: lesson\nmaturity: growing\n---\n\n# Cache stampede follows a cold deploy\n\n> Cache hit rate fell to 3%.\n>\n> From [[incidents/Acme 3 Checkout errors#^ev-8|Acme 3, finding 8]].\n';
    return {
      path: 'lessons/Cache stampede follows a cold deploy.md',
      title: 'Cache stampede follows a cold deploy',
      kind: 'lesson',
      markdown,
      offset: 0,
      totalChars: markdown.length,
      truncated: false,
      nextOffset: null,
      next: null,
      outgoing: [{ path: 'incidents/Acme 3 Checkout errors.md', title: 'Acme 3: Checkout errors' }],
      outgoingTotal: 1,
      backlinks: [{ path: 'index.md', title: 'Index' }],
      backlinksTotal: 1,
    };
  }

  async brainRecentChanges(_s: SessionScope, limit: number): Promise<BrainChangesView> {
    this.calls.push(`brainRecentChanges:${limit}`);
    return { changes: [{ date: '2026-09-27', action: 'refined', title: 'Cache stampede follows a cold deploy', path: 'lessons/Cache stampede follows a cold deploy.md' }] };
  }

  // 20260906-204144-data-source-sdk (T026): the two signal reads. The catalog
  // carries one source with a UUID-shaped connection label and the query
  // answers with a UUID inside a log line, so the mapping spec can prove the
  // provider payload is masked rather than refused.
  async signalCatalog(_s: SessionScope, i: ResolvedIncident): Promise<SignalCatalogView> {
    this.calls.push(`signalCatalog:${i.incidentId}`);
    return {
      sources: [
        {
          source: 'loki',
          kinds: ['logs'],
          connectionId: 'default',
          label: 'conn 0199a0f0-0000-7000-8000-0000000000aa',
          operations: [{ operation: 'queryRange', description: 'LogQL over a window', params: { query: 'LogQL' }, kind: 'logs' }],
        },
      ],
    };
  }

  async querySignals(
    _s: SessionScope,
    i: ResolvedIncident,
    args: SignalQueryArgs,
  ): Promise<SignalQueryView | SignalQueryRefusal> {
    this.calls.push(`querySignals:${i.incidentId}:${args.source}.${args.operation}`);
    if (args.operation === 'deleteEverything') return { refused: true, reason: 'unknown-operation' };
    if (args.source === 'datadog') {
      return {
        refused: true,
        reason: 'outside-room-scope',
        detail: 'outside-room-scope: datadog is not one of the sources attached to this room (Loki). get_signal_catalog lists only those.',
      };
    }
    return {
      source: args.source,
      operation: args.operation,
      params: args.params ?? {},
      fetchedAt: '2026-09-06T14:02:00.000Z',
      raw: { lines: ['request 0199a0f0-0000-7000-8000-0000000000bb failed with 503'] },
    };
  }

  async acknowledge(
    s: SessionScope,
    i: ResolvedIncident,
    note?: string,
  ): Promise<AcknowledgementView> {
    this.calls.push(`acknowledge:${note ?? ''}`);
    return {
      acknowledged: true,
      incident: i.ref.displayId,
      by: s.displayName,
      at: '2026-07-31T15:50:00.000Z',
      changed: 'nothing — this records that you have seen the incident',
    };
  }
}

/** Parse the JSON body a tool result carries. */
export function body(result: { content: Array<{ text: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0].text) as Record<string, unknown>;
}
