// diagnosis.service.spec.ts — 112-diagnosis-run-scope-fix (US3).
//
// isRunActive is the pure DECISION half of the fix for the review-caught
// check-then-act race in PR #1928 (see diagnosis.service.ts's doc comment
// and startRun()/withRunStartLock). It is exported and dependency-free
// specifically so this decision is unit-testable with zero mocking,
// independent of the LOCKING that makes checking it and acting on it
// atomic — that half can only be proven by a real concurrent-request test
// against real Postgres (diagnosis-run-concurrency.integration-spec.ts).
import type { FrameAttachment } from '@landfall/context-frame';
import {
  AGENT_STEP_TEXT_MAX,
  DiagnosisService,
  RUN_FOCUS_MAX,
  agentStepPayload,
  isRunActive,
  resolveRunFocus,
  scopeFromAttachments,
  triggerLinks,
} from './diagnosis.service';

// specs/20260921-101054-war-room-chat-context (T040/T047/T048): the engine is
// mocked so the run's OPTIONS can be asserted — what the host hands
// runInvestigation is the contract (contracts/brief.md "Run options").
const mockRunInvestigation = jest.fn(async (_ctx: { entityHint: string }, _ports: unknown, _opts: Record<string, unknown>) => ({
  result: {},
  wallMs: 1,
}));
jest.mock('./esm-loader', () => ({
  loadDiagnosisEngine: jest.fn(async () => ({
    buildModel: () => ({}),
    runInvestigation: mockRunInvestigation,
    SCENARIO: { ctx: { entityHint: 'fixture entity', scope: { capabilities: [], resources: [] } }, data: {} },
  })),
}));

// specs/20260921-101054-war-room-chat-context (T010, research.md R5): the
// `agent.step` payload both narration ports append for a `{ kind: 'step' }`
// narration — the same pure-helper shape as isRunActive, so the mapping is
// covered without the engine, the Nest container, or a fake timeline.
describe('agentStepPayload', () => {
  it('carries the step text and the run it belongs to', () => {
    expect(agentStepPayload('Querying core-api error rate', 4)).toEqual({ text: 'Querying core-api error rate', runSeq: 4 });
  });

  it('trims surrounding whitespace', () => {
    expect(agentStepPayload('  Reading the runbook \n', 0)).toEqual({ text: 'Reading the runbook', runSeq: 0 });
  });

  it('truncates to 200 characters rather than rejecting (a step is progress narration, not a claim)', () => {
    const long = 'x'.repeat(AGENT_STEP_TEXT_MAX + 50);
    const out = agentStepPayload(long, 7);
    expect(out.text).toHaveLength(AGENT_STEP_TEXT_MAX);
    expect(out.runSeq).toBe(7);
  });

  it('never throws on a missing text (the engine is untrusted input here)', () => {
    expect(agentStepPayload(undefined, 2)).toEqual({ text: '', runSeq: 2 });
  });
});

describe('isRunActive', () => {
  it('is false when no run has ever started', () => {
    expect(isRunActive([{ seq: 0, type: 'incident.triggered' }])).toBe(false);
  });

  it('is true when the most recent agent.run.started has no later terminal event', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'incident.triggered' },
        { seq: 1, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });

  it('is false once the run has concluded', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.concluded' },
      ]),
    ).toBe(false);
  });

  it('is false once the run has given up', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.gaveup' },
      ]),
    ).toBe(false);
  });

  it('is true for a SECOND started run that itself has not terminated, even after an earlier one concluded', () => {
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.started' },
        { seq: 1, type: 'agent.run.concluded' },
        { seq: 2, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });

  it('is false for an empty timeline', () => {
    expect(isRunActive([])).toBe(false);
  });

  it('ignores a terminal event that happened BEFORE the most recent start (out-of-order seq is not mistaken for termination)', () => {
    // A terminal event only counts if its seq is greater than the latest
    // agent.run.started's seq — a stale/earlier terminal row must not mask
    // a genuinely active later run.
    expect(
      isRunActive([
        { seq: 0, type: 'agent.run.gaveup' },
        { seq: 1, type: 'agent.run.started' },
      ]),
    ).toBe(true);
  });
});

// ── specs/20260921-101054-war-room-chat-context ─────────────────────────────

const by = { humanActorId: 'user-1' };
const att = (seq: number, kind: FrameAttachment['kind'], ref: Record<string, string>, label = ''): FrameAttachment => ({ seq, kind, ref, label, by });

describe('resolveRunFocus (FR-027, research.md R14)', () => {
  it('a body focus wins and is attributed to the starter (with the display name when known)', () => {
    expect(resolveRunFocus([], 'user-1', '  the CDN origin  ', 'Ada')).toEqual({
      focus: 'the CDN origin',
      focusedBy: { humanActorId: 'user-1', displayName: 'Ada' },
    });
    expect(resolveRunFocus([], 'user-1', 'x')).toEqual({ focus: 'x', focusedBy: { humanActorId: 'user-1' } });
  });

  it('caps a body focus at the DTO bound rather than rejecting it (a non-HTTP caller may exceed it)', () => {
    expect(resolveRunFocus([], 'user-1', 'y'.repeat(RUN_FOCUS_MAX + 9))!.focus).toHaveLength(RUN_FOCUS_MAX);
  });

  it('without a body focus, takes the newest steer.recorded appended AFTER the last run started', () => {
    const tl = [
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'steer.recorded', actorId: 'user-9', payload: { focus: 'old steer' } },
      { seq: 2, type: 'agent.run.started', payload: { focus: 'old steer' } },
      { seq: 3, type: 'agent.run.concluded' },
      { seq: 4, type: 'steer.recorded', actorId: 'user-2', payload: { focus: 'the ALB', displayName: 'Bo' } },
    ];
    expect(resolveRunFocus(tl, 'user-1', undefined)).toEqual({ focus: 'the ALB', focusedBy: { humanActorId: 'user-2', displayName: 'Bo' } });
  });

  it('a steer an earlier run already consumed is never re-applied; whitespace-only body focus counts as absent', () => {
    const tl = [
      { seq: 1, type: 'steer.recorded', actorId: 'user-9', payload: { focus: 'consumed' } },
      { seq: 2, type: 'agent.run.started', payload: { focus: 'consumed' } },
    ];
    expect(resolveRunFocus(tl, 'user-1', '   ')).toBeUndefined();
  });
});

describe('triggerLinks (FR-026)', () => {
  it('reads the incident.triggered row\'s links, and nothing when the trigger carried none', () => {
    const links = [{ kind: 'runbook', url: 'https://wiki.example.com/rb' }];
    expect(triggerLinks([{ seq: 0, type: 'incident.triggered', payload: { links } } as never])).toEqual(links);
    expect(triggerLinks([{ seq: 0, type: 'incident.triggered', payload: {} } as never])).toEqual([]);
    expect(triggerLinks([])).toEqual([]);
  });
});

describe('scopeFromAttachments (FR-024, research.md R8)', () => {
  const lookups = {
    component: jest.fn(async (id: string) =>
      id === 'el-checkout' ? { title: 'checkout', elementKey: 'service:checkout', dependencies: ['payments-db', 'redis'] } : null,
    ),
    reposForService: jest.fn(async (service: string) =>
      service === 'checkout'
        ? [
            { owner: 'acme', repo: 'checkout-legacy', service: 'checkout', status: 'pending-confirmation' as const },
            { owner: 'acme', repo: 'checkout', service: 'checkout', status: 'confirmed' as const },
          ]
        : [],
    ),
  };

  it('is undefined when nothing is pinned (the fixture/eval prompt stays byte-identical)', async () => {
    await expect(scopeFromAttachments([], lookups)).resolves.toEqual({ scope: undefined, componentIds: [] });
  });

  it('a component pins the element, its dependencies, and its CONFIRMED repo mapping (pending ignored when a confirmed one exists)', async () => {
    const { scope, componentIds } = await scopeFromAttachments([att(3, 'component', { elementId: 'el-checkout' }, 'checkout')], lookups);
    expect(componentIds).toEqual(['el-checkout']);
    expect(scope).toEqual({
      component: { title: 'checkout', elementKey: 'service:checkout', dependencies: ['payments-db', 'redis'] },
      repos: [{ owner: 'acme', repo: 'checkout', service: 'checkout' }],
    });
  });

  it('a deleted component leaves the chip but scoping falls back — no component, its id still reaches the instructions lookup', async () => {
    const { scope, componentIds } = await scopeFromAttachments(
      [att(3, 'component', { elementId: 'el-gone' }, 'gone'), att(5, 'window', { since: '2026-09-21T09:00:00Z', until: '2026-09-21T10:00:00Z' })],
      lookups,
    );
    expect(componentIds).toEqual(['el-gone']);
    expect(scope).toEqual({ window: { since: '2026-09-21T09:00:00Z', until: '2026-09-21T10:00:00Z' } });
  });

  it('folds every kind: attached repos (deduped against the mapping), sources with connection, artifacts and past incidents with labels', async () => {
    const { scope } = await scopeFromAttachments(
      [
        att(1, 'repo', { owner: 'acme', repo: 'checkout' }),
        att(2, 'repo', { owner: 'acme', repo: 'edge' }),
        att(3, 'component', { elementId: 'el-checkout' }),
        att(4, 'source', { source: 'cloudwatch', connection: 'prod' }),
        att(5, 'source', { source: 'coralogix' }),
        att(6, 'artifact', { artifactId: 'art-1' }, 'deploy log'),
        att(7, 'past_incident', { incidentId: 'inc-9' }, 'INC-9 CDN outage'),
      ],
      lookups,
    );
    expect(scope).toEqual({
      component: { title: 'checkout', elementKey: 'service:checkout', dependencies: ['payments-db', 'redis'] },
      repos: [
        { owner: 'acme', repo: 'checkout' },
        { owner: 'acme', repo: 'edge' },
      ],
      sources: ['cloudwatch (connection prod)', 'coralogix'],
      artifacts: ['deploy log [art-1]'],
      pastIncidents: ['INC-9 CDN outage [inc-9]'],
    });
  });

  it('a failing lookup degrades to "not pinned", never a failed run', async () => {
    const failing = { component: jest.fn(async () => { throw new Error('db down'); }), reposForService: jest.fn(async () => { throw new Error('db down'); }) };
    await expect(scopeFromAttachments([att(1, 'component', { elementId: 'el-checkout' })], failing)).resolves.toEqual({
      scope: undefined,
      componentIds: ['el-checkout'],
    });
  });
});

// The run itself, with the engine mocked: what lands on `agent.run.started`
// and what `runInvestigation` is handed. Same Object.create construction as
// diagnosis-recovery.spec.ts, so private collaborators can be stubbed by name.
type SvcView = {
  incidents: { getTimeline: jest.Mock; appendSystemEvent: jest.Mock };
  prisma: { $transaction: (fn: (tx: unknown) => unknown) => unknown; user: { findUnique: jest.Mock } };
  config: Record<string, unknown>;
  modelProvider: { modelLabel: () => string; config: unknown };
  instructions: { orgInstructionsForRun: jest.Mock };
  runbooks: { read: jest.Mock };
  widgetBuild: { buildAndRender: jest.Mock };
  logger: { warn: jest.Mock; error: jest.Mock };
  runScopeLookups: () => unknown;
  executeRun: DiagnosisService['executeRun'];
};

function makeRun(seed: Array<{ seq: number; type: string; payload?: Record<string, unknown>; actorId?: string }>) {
  const events = seed.map((e) => ({ ...e, payload: e.payload ?? {} }));
  const svc = Object.create(DiagnosisService.prototype) as unknown as SvcView;
  svc.incidents = {
    getTimeline: jest.fn(async () => events.map((e) => ({ ...e }))),
    appendSystemEvent: jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      events.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
    }),
  };
  svc.prisma = {
    $transaction: (fn) => fn({ $executeRaw: jest.fn() }),
    user: { findUnique: jest.fn(async () => ({ displayName: 'Ada', email: 'ada@example.com' })) },
  };
  svc.config = { diagnosisDataSource: 'fixture', diagnosisRunTimeoutMs: 5_000, orgMemoryQueryTimeoutMs: 100 };
  svc.modelProvider = { modelLabel: () => 'scripted (memory)', config: {} };
  svc.instructions = { orgInstructionsForRun: jest.fn(async () => 'Prefer the payments service.') };
  svc.runbooks = {
    read: jest.fn(async (links: Array<{ kind: string; url: string }>, narrate: (e: { kind: 'step'; text: string }) => void) => {
      const out = [];
      for (const l of links) {
        if (l.kind !== 'runbook') continue;
        narrate({ kind: 'step', text: `Read the runbook linked in the alert: ${new URL(l.url).host}` });
        out.push({ url: l.url, text: 'Step 1: roll back.' });
      }
      return out;
    }),
  };
  svc.widgetBuild = { buildAndRender: jest.fn(async () => ({ ok: true })) };
  svc.logger = { warn: jest.fn(), error: jest.fn() };
  svc.runScopeLookups = () => ({
    component: async (id: string) => (id === 'el-checkout' ? { title: 'checkout', elementKey: 'service:checkout', dependencies: ['redis'] } : null),
    reposForService: async () => [{ owner: 'acme', repo: 'checkout', service: 'checkout', status: 'confirmed' as const }],
  });
  // tenant resolution is a private prisma read; the run only needs an id.
  (svc as unknown as { resolveTenantId: () => Promise<string> }).resolveTenantId = async () => 'tenant-1';
  return { svc, events };
}

describe('DiagnosisService run start (T040/T047/T048, engine mocked)', () => {
  beforeEach(() => mockRunInvestigation.mockClear());

  it('records a body focus (attributed, named) on agent.run.started and hands runInvestigation the focus', async () => {
    const { svc, events } = makeRun([{ seq: 0, type: 'incident.triggered', payload: { title: 'x' } }]);
    await svc.executeRun('org', 'inc-1', 'user-1', { focus: 'the CDN origin' });
    const started = events.find((e) => e.type === 'agent.run.started')!;
    expect(started.payload).toEqual({ model: 'scripted (memory)', focus: 'the CDN origin', focusedBy: { humanActorId: 'user-1', displayName: 'Ada' } });
    const opts = mockRunInvestigation.mock.calls[0]![2];
    expect(opts.focus).toBe('the CDN origin');
    expect(opts.scope).toBeUndefined();
    expect(opts.runbooks).toBeUndefined();
    expect(opts.orgInstructions).toBe('Prefer the payments service.');
  });

  it('a run the budget stopped is recorded as gave up with the guardrail code, never as concluded, and its ledger row is not marked failed (finding 10)', async () => {
    const { svc, events } = makeRun([{ seq: 0, type: 'incident.triggered', payload: { title: 'x' } }]);
    const reservation = { id: 'row-1', kind: 'diagnosis', settle: jest.fn(async () => undefined), markFailed: jest.fn(async () => undefined) };
    (svc as unknown as { guardrails: unknown }).guardrails = { reserve: jest.fn(async () => reservation), buildBudget: jest.fn(() => ({})) };
    const message = 'Stopped: this run reached its limit of 40 model calls.';
    mockRunInvestigation.mockRejectedValueOnce(Object.assign(new Error(message), { name: 'AgentBudgetStoppedError', stopped: { code: 'max_model_calls', message } }));
    await svc.executeRun('org', 'inc-1', 'user-1');
    expect(events.find((e) => e.type === 'agent.run.gaveup')?.payload).toEqual({ error: message, guardrail: 'max_model_calls' });
    expect(events.some((e) => e.type === 'agent.run.concluded')).toBe(false);
    expect(reservation.markFailed).not.toHaveBeenCalled();
    expect(svc.logger.error).not.toHaveBeenCalled(); // a limit working as designed is not an error
  });

  it('an ordinary failure still marks the ledger row failed (the stop handling is not a blanket swallow)', async () => {
    const { svc, events } = makeRun([{ seq: 0, type: 'incident.triggered', payload: { title: 'x' } }]);
    const reservation = { id: 'row-1', kind: 'diagnosis', settle: jest.fn(async () => undefined), markFailed: jest.fn(async () => undefined) };
    (svc as unknown as { guardrails: unknown }).guardrails = { reserve: jest.fn(async () => reservation), buildBudget: jest.fn(() => ({})) };
    mockRunInvestigation.mockRejectedValueOnce(new Error('bedrock exploded'));
    await svc.executeRun('org', 'inc-1', 'user-1');
    expect(reservation.markFailed).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.type === 'agent.run.gaveup')?.payload).toEqual({ error: 'bedrock exploded' });
  });

  it('consumes an un-consumed steer.recorded when the starter passed no focus', async () => {
    const { svc, events } = makeRun([
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'steer.recorded', actorId: 'user-2', payload: { focus: 'look at the ALB', displayName: 'Bo' } },
    ]);
    await svc.executeRun('org', 'inc-1', 'user-1');
    const started = events.find((e) => e.type === 'agent.run.started')!;
    expect(started.payload).toMatchObject({ focus: 'look at the ALB', focusedBy: { humanActorId: 'user-2', displayName: 'Bo' } });
    expect(mockRunInvestigation.mock.calls[0]![2].focus).toBe('look at the ALB');
  });

  it('builds the scope from a component attachment, makes the component the entityHint, and passes the pinned ids to the instructions lookup', async () => {
    const { svc } = makeRun([
      { seq: 0, type: 'incident.triggered' },
      { seq: 1, type: 'context.attached', actorId: 'user-1', payload: { kind: 'component', ref: { elementId: 'el-checkout' }, label: 'checkout' } },
      { seq: 2, type: 'context.attached', actorId: 'user-1', payload: { kind: 'window', ref: { since: '2026-09-21T09:00:00Z', until: '2026-09-21T10:00:00Z' }, label: 'last hour' } },
    ]);
    await svc.executeRun('org', 'inc-1', 'user-1');
    const [ctx, , opts] = mockRunInvestigation.mock.calls[0]!;
    expect(ctx.entityHint).toBe('checkout');
    expect(opts.scope).toEqual({
      component: { title: 'checkout', elementKey: 'service:checkout', dependencies: ['redis'] },
      window: { since: '2026-09-21T09:00:00Z', until: '2026-09-21T10:00:00Z' },
      repos: [{ owner: 'acme', repo: 'checkout', service: 'checkout' }],
    });
    expect(svc.instructions.orgInstructionsForRun).toHaveBeenCalledWith('tenant-1', ['el-checkout']);
    expect(started(svc).payload).toEqual({ model: 'scripted (memory)' }); // no focus → none recorded
  });

  it('reads the trigger\'s runbook links through the reader, lands each as an agent.step of THIS run, and passes the text to the engine', async () => {
    const links = [
      { kind: 'runbook', url: 'https://wiki.example.com/runbooks/checkout' },
      { kind: 'dashboard', url: 'https://grafana.example.com/d/1' },
    ];
    const { svc, events } = makeRun([{ seq: 0, type: 'incident.triggered', payload: { links } }]);
    await svc.executeRun('org', 'inc-1', 'user-1');
    expect(svc.runbooks.read).toHaveBeenCalledWith(links, expect.any(Function));
    const runSeq = events.find((e) => e.type === 'agent.run.started')!.seq;
    const steps = events.filter((e) => e.type === 'agent.step');
    expect(steps).toEqual([{ seq: expect.any(Number), type: 'agent.step', payload: { text: 'Read the runbook linked in the alert: wiki.example.com', runSeq } }]);
    expect(mockRunInvestigation.mock.calls[0]![2].runbooks).toEqual([
      { url: 'https://wiki.example.com/runbooks/checkout', text: 'Step 1: roll back.' },
    ]);
  });

  function started(svc: SvcView) {
    const calls = svc.incidents.appendSystemEvent.mock.calls as Array<[string, string, { type: string; payload: Record<string, unknown> }]>;
    return calls.map((c) => c[2]).find((d) => d.type === 'agent.run.started')!;
  }
});

// 2026-09-29: the full run's Investigation status card names a fix only when
// the remediation lanes would carry it: Beacon's latest suggestion resting on
// a hypothesis that cites a resource Beacon actually read (beacon-suggestions.ts).
// It used to show every description the engine passed to the proposal port.
describe('DiagnosisService run: the status card names only a fix Beacon suggested on evidence it read', () => {
  const ROOT_CAUSE = 'Release v2.3.1 of web-edge exhausted the origin connection pool.';
  const DURABLE = 'Raise the origin pool limit in the web-edge config.';
  type Ports = {
    narrate: (e: Record<string, unknown>) => void;
    hypothesis: (h: Record<string, unknown>) => void;
    proposal: (p: Record<string, unknown>) => void;
  };
  type Row = { seq: number; type: string; payload: Record<string, unknown> };

  const statusCards = (events: Row[]) =>
    events
      .filter((e) => e.type === 'agent.widget.executed' && e.payload.widgetId === 'w-status')
      .map((e) => ({ lines: (e.payload.data as { lines: Array<{ message: string }> }).lines.map((l) => l.message), sourceSeqs: e.payload.sourceSeqs as number[] }));
  const lanes = (events: Row[]) => events.filter((e) => e.type === 'remediation.proposed' && e.payload.kind === 'action');

  const runWith = async (drive: (ports: Ports) => void) => {
    mockRunInvestigation.mockImplementationOnce(async (_ctx, ports) => {
      drive(ports as Ports);
      return { result: {}, wallMs: 1 };
    });
    const { svc, events } = makeRun([{ seq: 0, type: 'incident.triggered', payload: { title: 'Checkout errors' } }]);
    await svc.executeRun('org', 'inc-1', 'user-1');
    return events as Row[];
  };

  it('a fix resting on a hypothesis that cites a read Beacon made is on the last card, with the hypothesis it rests on as a source', async () => {
    const events = await runWith((ports) => {
      ports.narrate({ kind: 'query', source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'origin/p99' });
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' });
    });

    const hyp = events.find((e) => e.type === 'agent.hypothesis.raised')!;
    const last = statusCards(events).at(-1)!;
    expect(last.lines).toContain('Phase: concluded');
    expect(last.lines).toContain(`Suggested fix (apply outside Landfall): ${DURABLE}`);
    expect(last.sourceSeqs).toEqual([hyp.seq]);
    expect(lanes(events).map((e) => e.payload.description)).toEqual([DURABLE]);
  });

  it.each([
    ['cites a resource Beacon never read', (ports: Ports) => {
      ports.narrate({ kind: 'query', source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'origin/p99' });
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.8, evidence: ['deploy/changes'] });
    }],
    ['cites a read that just failed', (ports: Ports) => {
      ports.narrate({ kind: 'query-failed', source: 'aws', operation: 'describeServices', resource: 'ecs/service', error: 'not emulated' });
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.6, evidence: ['ecs/service'] });
    }],
    ['cites only a refused read', (ports: Ports) => {
      ports.narrate({ kind: 'denied', source: 'cloudwatch', operation: 'describeAlarms', resource: 'cloudwatch/alarms' });
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.5, evidence: ['cloudwatch/alarms'] });
    }],
  ])('a fix resting on a hypothesis that %s is on no card and in no lane', async (_label, before) => {
    const events = await runWith((ports) => {
      before(ports);
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' });
    });

    // Recorded as what the engine did, never shown as Beacon's suggestion.
    expect(events.find((e) => e.type === 'agent.remediation.proposed')).toBeDefined();
    const cards = statusCards(events);
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.lines.some((l) => l.startsWith('Suggested fix'))).toBe(false);
    expect(lanes(events)).toEqual([]);
  });
});
