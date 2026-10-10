// chat-reaction.service.spec.ts — feature 20260818-202035 (US1, T011). Offline
// unit coverage of the rewritten react()/onEvent() dispatch logic: real-turn
// dispatch happens only via the (now-narrowed, T003) directed-address gate;
// the rate window's over-budget path visibly defers rather than silently
// dropping (FR-003); a real turn's text becomes a synthesized:true reply
// (corrected polarity — see reaction-events' AgentMessagePayload and
// a7-templated-disclosure.ts); an empty model turn is the FR-007 honest-miss.
//
// No Nest DI container (matches this codebase's own established pattern —
// see demo-connection.service.spec.ts — of constructing the plain class
// directly with hand-built fakes, not `Test.createTestingModule`).
// `@landfall/persistence`'s `orgByTenantId` and `./esm-loader`'s
// `loadDiagnosisEngine` are module-mocked; every other dependency is a
// hand-built fake with an in-memory event log faithfully replicating
// `appendSystemEvent`'s optimistic-concurrency semantics.
import type { WidgetBuildService } from '../dashboards/widget-build.service';
import { ChatReactionService } from './chat-reaction.service';
import type { EventBus, DomainEvent } from '@landfall/events';
import type { IncidentsService } from '../incidents/incidents.service';
import type { PrismaService } from '@landfall/persistence';
import type { AppConfigService } from '@landfall/config';
import type { SignalsService } from '../signals/signals.service';
import type { AdmissionService } from '../vetting/admission.service';
import type { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import type { SharedRateWindow } from './shared-rate-window';
import type { ModelProviderPort } from './model-provider.token';

/** The one org row; `chatQuestionGraceMs` is the governance override
 * (20260921-101054, T034/T035) a test can set. */
const orgRow: { slug: string; name: string; chatQuestionGraceMs: number | null } = { slug: 'acme', name: 'Acme', chatQuestionGraceMs: null };
jest.mock('@landfall/persistence', () => ({
  orgByTenantId: jest.fn(async () => ({ ...orgRow })),
}));

const mockAnswerDirectedMessage = jest.fn();
jest.mock('./esm-loader', () => ({
  loadDiagnosisEngine: jest.fn(async () => ({
    buildModel: () => ({}),
    answerDirectedMessage: mockAnswerDirectedMessage,
    SCENARIO: { ctx: { scope: { resources: [] } } },
  })),
}));

interface FakeEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  actorType?: string;
  actorId?: string;
}

function makeFakeIncidents() {
  const events: FakeEvent[] = [];
  const incidents = {
    getTimeline: jest.fn(async () => events.map((e) => ({ ...e }))),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorId: string) => {
      if (events.some((e) => e.seq === dto.expectedSeq)) {
        const { ConflictException } = await import('@nestjs/common');
        throw new ConflictException('seq taken');
      }
      // The system actor, as `IncidentsService.appendSystemEvent` records it.
      events.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload, actorType: 'system', actorId });
      return { seq: dto.expectedSeq, type: dto.type, payload: dto.payload };
    }),
    getState: jest.fn(async () => ({ state: { status: 'open' } })),
  } as unknown as IncidentsService;
  return { incidents, events };
}

function makeDeps(chatReaction: Partial<{ alwaysReply: boolean; questionGraceMs: number }> = {}, guardrails?: unknown) {
  const { incidents, events } = makeFakeIncidents();
  const bus = { subscribe: jest.fn() } as unknown as EventBus;
  const prisma = {} as unknown as PrismaService;
  const config = {
    // 20260921-101054 (research R7, recorded reversal): `alwaysReply` now
    // defaults to FALSE in AppConfigService; a test that wants the 2026-09-13
    // answer-everything mode passes `{ alwaysReply: true }`. The grace is kept
    // tiny here so a deferred question resolves inside the test.
    chatReaction: { enabled: true, maxPerMin: 6, mention: '@agent', alwaysReply: false, questionGraceMs: 5, ...chatReaction },
    diagnosisRunTimeoutMs: 30_000,
  } as unknown as AppConfigService;
  const signals = {
    listPlugins: jest.fn(async () => []),
    incidentCatalog: jest.fn(async () => []),
    resolveTenant: jest.fn(async () => ({ tenantId: 'tenant-1', actorId: 'diagnosis-agent' })),
  } as unknown as SignalsService;
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: false })) } as unknown as AdmissionService;
  const orgMemory = { findRelevant: jest.fn(async () => []) } as unknown as OrgMemoryReadService;
  const rateWindow = { tryAcquire: jest.fn(async () => true) } as unknown as SharedRateWindow;
  // 20260904-130050: the shared widget build path; the chat path used to append an empty card.
  const widgetBuild = { buildAndRender: jest.fn(async () => ({ ok: true })) } as unknown as WidgetBuildService;
  // pluggable-core T021: the MODEL_PROVIDER port; the engine is mocked above, so
  // only `config` needs to be a value buildModel can be handed.
  const memoryConfig = { name: 'memory', modelId: 'scripted', label: 'scripted (memory)', maxTokens: 256 } as const;
  const modelProvider: ModelProviderPort = {
    name: 'memory',
    config: memoryConfig,
    modelLabel: () => memoryConfig.label,
    capabilities: () => ({ toolCalling: false, streaming: true, maxTokens: 256 }),
  };
  const svc = new ChatReactionService(bus, incidents, prisma, config, signals, admission, orgMemory, widgetBuild, rateWindow, modelProvider, guardrails as never);
  return { svc, incidents, events, config, rateWindow, signals };
}

// actorId (top-level), not payload.humanActorId, is the real field a plain
// human chat.message carries its sender in — see chat-reaction.service.ts's
// own comment on the same real distinction found on the frontend side.
const humanChatEvent = (text: string, seq = 0, actorId = 'user-1'): DomainEvent =>
  ({
    seq,
    streamKey: 'incident:inc-1',
    tenantId: 'tenant-1',
    type: 'chat.message',
    actorType: 'human',
    actorId,
    payload: { text },
  }) as unknown as DomainEvent;

describe('ChatReactionService — US1 real-turn dispatch (feature 20260818-202035)', () => {
  beforeEach(() => {
    mockAnswerDirectedMessage.mockReset();
    orgRow.chatQuestionGraceMs = null;
  });

  it('with CHAT_REACTION_ALWAYS_REPLY=true (the 2026-09-13 mode, opt-in since 2026-09-21), calls the engine for a bare question immediately', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'Checkout is healthy.', result: {}, wallMs: 5 });
    const { svc } = makeDeps({ alwaysReply: true });
    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('is checkout healthy?', 0));
    expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
  });

  it('does NOT call the engine for room talk (no question, no "Beacon"/@agent) — FR-021', async () => {
    const { svc } = makeDeps();
    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('this looks bad, LB is saturated', 0));
    expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
  });

  it('calls the engine for a leading-token "Beacon" address, and posts the reply as synthesized:true, disclosedAsTemplated:false', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'Yes — the deploy at 14:02 also touched config.yaml.', result: {}, wallMs: 5 });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, did the deploy touch the config file?', 0));

    expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    const reply = events.find((e) => e.type === 'agent.message');
    expect(reply).toBeDefined();
    expect(reply?.payload.text).toBe('Yes — the deploy at 14:02 also touched config.yaml.');
    expect(reply?.payload.synthesized).toBe(true);
    expect(reply?.payload.disclosedAsTemplated).toBe(false);
    expect(reply?.payload.inReplyToSeq).toBe(0);
  });

  it('FR-007: an empty model turn (no final text) becomes an honest-miss reply, synthesized:false, disclosedAsTemplated:true — never silence', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: '', result: {}, wallMs: 5 });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, check something obscure', 0));

    const reply = events.find((e) => e.type === 'agent.message');
    expect(reply).toBeDefined();
    expect(reply?.payload.synthesized).toBe(false);
    expect(reply?.payload.disclosedAsTemplated).toBe(true);
    expect(String(reply?.payload.text)).not.toBe('');
  });

  it('FR-003: over the shared rate budget, posts a visible deferral notice instead of calling the engine — never silently dropped', async () => {
    const { svc, events, rateWindow } = makeDeps();
    (rateWindow.tryAcquire as jest.Mock).mockResolvedValue(false);

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, check X', 0));

    expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
    const reply = events.find((e) => e.type === 'agent.message');
    expect(reply).toBeDefined();
    expect(reply?.payload.disclosedAsTemplated).toBe(true);
    expect(reply?.payload.synthesized).toBe(false);
  });

  it('FR-009: a per-actor rate gate is checked in addition to the incident-wide one (T020) — over the PER-ACTOR budget alone still defers, even though the shared incident budget has room', async () => {
    const { svc, events, rateWindow } = makeDeps();
    (rateWindow.tryAcquire as jest.Mock).mockImplementation(async (scope: string) =>
      // shared incident-wide key admits; the per-actor key (contains ':') does not.
      !scope.includes(':'),
    );

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, check X', 0));

    expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
    const reply = events.find((e) => e.type === 'agent.message');
    expect(reply?.payload.disclosedAsTemplated).toBe(true); // deferred, not answered
  });

  it('T019: when the asker has their own edge.* contributions on this incident, the engine call\'s knownSoFar highlights them specifically', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'answer', result: {}, wallMs: 1 });
    const { svc, incidents } = makeDeps();
    // Seed the timeline with an edge contribution from THIS asker (user-1).
    await incidents.appendSystemEvent('acme', 'inc-1', { type: 'edge.finding', expectedSeq: 0, payload: { text: 'found a stale cache entry', humanActorId: 'user-1' } }, 'edge-agent-1');

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, what have I found so far?', 1));

    expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    const call = mockAnswerDirectedMessage.mock.calls[0][2] as { knownSoFar?: string };
    expect(call.knownSoFar).toContain('found a stale cache entry');
  });

  it('feature 20260819 follow-up: a codeRef+snippet finding from a directed reply also lands a codeFinding widget on the canvas', async () => {
    const codeRef = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 41, permalink: 'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L41' };
    const snippet = { lines: ['const x = 1;'], startLine: 41 };
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.finding({ text: 'missing check', resource: 'github/query', codeRef, snippet });
      return { text: 'see the code-finding widget below', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, show me the guard code', 0));

    const finding = events.find((e) => e.type === 'agent.finding');
    expect(finding?.payload.codeRef).toEqual(codeRef);
    const requested = events.find((e) => e.type === 'agent.widget.requested' && e.payload.widgetType === 'codeFinding');
    const executed = events.find((e) => e.type === 'agent.widget.executed' && e.payload.type === 'codeFinding');
    const findingSeq = finding?.seq;
    expect(requested?.payload).toEqual({ widgetId: `w-codefinding-${findingSeq}`, widgetType: 'codeFinding', title: 'acme/checkout:src/checkout.ts' });
    expect(executed?.payload).toEqual({ widgetId: `w-codefinding-${findingSeq}`, type: 'codeFinding', status: 'rendered', data: { codeRef, snippet, findingSeq } });
  });

  it('feature 20260920-132909 (US1): a finding citing a resource whose query just failed is flagged toolError: true (parity with diagnosis.service.ts, built from scratch here)', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'query-failed', source: 'aws', operation: 'describeServices', resource: 'ecs/service', error: 'not emulated' });
      ports.finding({ text: 'the service is unhealthy', resource: 'ecs/service' });
      return { text: 'see the finding', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, what does the ECS service look like?', 0));

    const finding = events.find((e) => e.type === 'agent.finding');
    expect(finding?.payload.toolError).toBe(true);
  });

  it('feature 20260920-132909 (US1): a finding citing an UNRELATED resource is not flagged, even after a different resource failed', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'query-failed', source: 'aws', operation: 'describeServices', resource: 'ecs/service', error: 'not emulated' });
      ports.finding({ text: 'p95 rose', resource: 'checkout-service/latency' });
      return { text: 'see the finding', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, what does latency look like?', 0));

    const finding = events.find((e) => e.type === 'agent.finding');
    expect(finding?.payload).not.toHaveProperty('toolError');
  });

  it('feature 20260920-132909 (US1): a hypothesis whose evidence cites a resource that just failed is flagged toolError: true', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'query-failed', source: 'aws', operation: 'describeServices', resource: 'ecs/service', error: 'not emulated' });
      ports.hypothesis({ statement: 'the ECS service is the root cause', evidence: ['ecs/service'] });
      return { text: 'see the hypothesis', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, what caused it?', 0));

    const hyp = events.find((e) => e.type === 'agent.hypothesis.raised');
    expect(hyp?.payload.toolError).toBe(true);
  });

  it('specs/20260921-101054-war-room-chat-context (T010, R5): a `step` narration lands as an agent.step row carrying the source message seq as runSeq, and never as an agent.query', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'step', text: '  Checking the ECS service health  ' });
      ports.narrate({ kind: 'query', source: 'aws', operation: 'describeServices', resource: 'ecs/service' });
      return { text: 'looks healthy', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, is the ECS service healthy?', 3));

    const steps = events.filter((e) => e.type === 'agent.step');
    expect(steps).toHaveLength(1);
    expect(steps[0].payload).toEqual({ text: 'Checking the ECS service health', runSeq: 3 });
    // The read narration still lands as before; the step did not leak into it.
    const queries = events.filter((e) => e.type === 'agent.query');
    expect(queries).toHaveLength(1);
    expect(queries[0].payload).toEqual({ source: 'aws', operation: 'describeServices', resource: 'ecs/service' });
    expect(queries[0].payload).not.toHaveProperty('text');
  });

  it('feature 20260819 follow-up: a finding with no codeRef/snippet produces no codeFinding widget (unchanged behavior)', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.finding({ text: 'error rate spiked', resource: 'cloudwatch/query' });
      return { text: 'answer', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('Beacon, what changed?', 0));

    // A no-data status widget still lands (unrelated, pre-existing behavior)
    // — only a codeFinding widget must be absent here.
    expect(events.find((e) => e.type === 'agent.widget.requested' && e.payload.widgetType === 'codeFinding')).toBeUndefined();
  });

  it('at-most-once: a second delivery of the same source seq does not call the engine twice', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'answer', result: {}, wallMs: 1 });
    const { svc } = makeDeps();
    const event = humanChatEvent('Beacon, check X', 0);

    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(event);
    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(event); // redelivery, same seq

    expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
  });

  // specs/20260921-101054-war-room-chat-context (T035, FR-021, research R7).
  describe('addressing policy (20260921-101054, FR-021)', () => {
    type Svc = { onEvent(e: DomainEvent): Promise<void>; sleep(ms: number): Promise<void> };
    const listeningOff = (seq: number): FakeEvent => ({ seq, type: 'beacon.listening.changed', payload: { listening: false } });

    it('a bare question reacts AFTER the grace when no human answered — the wait uses the configured grace', async () => {
      mockAnswerDirectedMessage.mockResolvedValue({ text: 'Checkout is healthy.', result: {}, wallMs: 5 });
      const { svc, events } = makeDeps({ questionGraceMs: 7 });
      const waited: number[] = [];
      (svc as unknown as Svc).sleep = async (ms: number) => { waited.push(ms); };

      await (svc as unknown as Svc).onEvent(humanChatEvent('is checkout healthy?', 0));

      expect(waited).toEqual([7]);
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
      expect(events.find((e) => e.type === 'agent.message')?.payload.inReplyToSeq).toBe(0);
    });

    it('the organization\'s chatQuestionGraceMs overrides the environment grace', async () => {
      mockAnswerDirectedMessage.mockResolvedValue({ text: 'ok', result: {}, wallMs: 1 });
      orgRow.chatQuestionGraceMs = 30_000;
      const { svc } = makeDeps({ questionGraceMs: 7 });
      const waited: number[] = [];
      (svc as unknown as Svc).sleep = async (ms: number) => { waited.push(ms); };

      await (svc as unknown as Svc).onEvent(humanChatEvent('why is p95 up?', 0));

      expect(waited).toEqual([30_000]);
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    });

    it('a bare question a human answered during the grace gets no Beacon turn', async () => {
      const { svc, events, incidents } = makeDeps();
      (svc as unknown as Svc).sleep = async () => {
        await incidents.appendSystemEvent('acme', 'inc-1', { type: 'chat.message', expectedSeq: 1, payload: { text: 'yes, it is the LB' } }, 'user-2');
        (events[events.length - 1] as FakeEvent & { actorType?: string }).actorType = 'human';
      };

      await (svc as unknown as Svc).onEvent(humanChatEvent('is checkout healthy?', 0));

      expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
      expect(events.find((e) => e.type === 'agent.reaction')).toBeUndefined();
    });

    it('the grace wait holds no in-flight state: a directed message on the same incident reacts while a question is waiting', async () => {
      mockAnswerDirectedMessage.mockResolvedValue({ text: 'answer', result: {}, wallMs: 1 });
      const { svc, events } = makeDeps();
      let release: () => void = () => undefined;
      (svc as unknown as Svc).sleep = () => new Promise<void>((r) => { release = r; });

      const waiting = (svc as unknown as Svc).onEvent(humanChatEvent('is it the cache?', 0));
      await new Promise((r) => setImmediate(r));
      // The directed message is on the timeline by the time it is delivered
      // (the outbox relay publishes what was appended), as in production.
      events.push({ seq: 1, type: 'chat.message', payload: { text: 'Beacon, check the ALB' } });
      (events[events.length - 1] as FakeEvent & { actorType?: string }).actorType = 'human';
      await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, check the ALB', 1, 'user-2'));
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);

      release();
      await waiting;
      // The directed message at seq 1 was a human chat.message after seq 0, so the question is left alone.
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    });

    // PR review finding (BLOCKING 2): the reverse race from the test above — a
    // directed reaction already IN FLIGHT (holding `inFlight`) when a deferred
    // question's grace ends. Before the fix, `onEvent` checked `inFlight` only
    // AFTER the grace `sleep`, with no re-check/hold — the deferred question
    // was silently dropped forever whenever an unrelated turn happened to
    // still be running at that exact moment (the scenario write-up: Alice's
    // directed turn takes ~25s and holds `inFlight`; Bob's bare question,
    // posted 1s later, defers for 20s and wakes to find Alice's turn still
    // running). This asserts the deferred question is NOT dropped: it waits
    // for Alice's turn, re-evaluates, and still gets exactly one reply.
    it('a directed reaction in flight while a deferred question wakes: the deferred question still gets exactly one reply, not dropped', async () => {
      const { svc, events } = makeDeps();
      let releaseAlice: () => void = () => undefined;
      const alicePending = new Promise<{ text: string; result: Record<string, unknown>; wallMs: number }>((resolve) => {
        releaseAlice = () => resolve({ text: 'Checked the ALB — it is healthy.', result: {}, wallMs: 1 });
      });
      mockAnswerDirectedMessage.mockImplementation(async (_ctx: unknown, _ports: unknown, opts: { question: string }) =>
        opts.question.includes('ALB') ? alicePending : { text: 'Yes, it looks like the cache.', result: {}, wallMs: 1 },
      );
      // Bob's grace itself is not what this test is about — resolve it
      // immediately, so the only thing determining whether he gets a reply is
      // the inFlight/wait-and-reevaluate logic under test.
      (svc as unknown as Svc).sleep = async () => undefined;

      // Alice: a directed "Beacon, ..." message (seq 9) — reacts NOW (no
      // grace), starts a real turn, and holds `inFlight` until releaseAlice().
      const alice = (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, check the ALB', 9, 'alice'));
      // Let Alice's turn actually reach the pending mockAnswerDirectedMessage
      // call (and, well before that, set `inFlight`) before Bob's message
      // arrives — same setImmediate-flush choreography the "grace wait holds
      // no in-flight state" test above uses; everything in between is
      // Promise-based (no real timers), so this fully drains it.
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));

      // Bob: a bare question (seq 10), posted while Alice's turn is running —
      // defers, then wakes (sleep resolves immediately, above) to find Alice's
      // turn still in flight.
      const bob = (svc as unknown as Svc).onEvent(humanChatEvent('is it the cache?', 10, 'bob'));
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      // Bob must not have been answered yet — he is (correctly) still waiting
      // on Alice's in-flight turn, not dropped and not double-counted.
      expect(events.filter((e) => e.type === 'agent.message' && e.payload.inReplyToSeq === 10)).toHaveLength(0);

      // Alice's turn finishes — this must unblock Bob's wait.
      releaseAlice();
      await alice;
      await bob;

      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(2);
      const aliceReplies = events.filter((e) => e.type === 'agent.message' && e.payload.inReplyToSeq === 9);
      expect(aliceReplies).toHaveLength(1);
      const bobReplies = events.filter((e) => e.type === 'agent.message' && e.payload.inReplyToSeq === 10);
      expect(bobReplies).toHaveLength(1); // exactly one reply — not dropped, not doubled
      expect(bobReplies[0]?.payload.text).toBe('Yes, it looks like the cache.');
    });

    it('listening off (beacon.listening.changed {listening:false}) silences a bare question but not a directed address', async () => {
      mockAnswerDirectedMessage.mockResolvedValue({ text: 'answer', result: {}, wallMs: 1 });
      const { svc, events } = makeDeps();
      (svc as unknown as Svc).sleep = async () => undefined;
      events.push(listeningOff(0));

      await (svc as unknown as Svc).onEvent(humanChatEvent('is checkout healthy?', 1));
      expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();

      await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, is checkout healthy?', 2));
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    });

    it('a question replying inside a thread a human took back after Beacon\'s reply is skipped (thread-paused), a directed reply there is not', async () => {
      mockAnswerDirectedMessage.mockResolvedValue({ text: 'answer', result: {}, wallMs: 1 });
      const { svc, events } = makeDeps();
      (svc as unknown as Svc).sleep = async () => undefined;
      events.push({ seq: 0, type: 'chat.message', payload: { text: 'is it the cache?' } });
      events.push({ seq: 1, type: 'agent.message', payload: { text: 'Looks like it.', inReplyToSeq: 0 } });
      events.push({ seq: 2, type: 'chat.message', payload: { text: 'no, I checked, it is the LB', inReplyToSeq: 0 } });
      (events[0] as FakeEvent & { actorType?: string }).actorType = 'human';
      (events[2] as FakeEvent & { actorType?: string }).actorType = 'human';

      const inThread = { ...humanChatEvent('so is it the LB?', 3, 'user-3'), payload: { text: 'so is it the LB?', inReplyToSeq: 0 } } as unknown as DomainEvent;
      await (svc as unknown as Svc).onEvent(inThread);
      expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();

      const directed = { ...humanChatEvent('Beacon, so is it the LB?', 4, 'user-3'), payload: { text: 'Beacon, so is it the LB?', inReplyToSeq: 0 } } as unknown as DomainEvent;
      await (svc as unknown as Svc).onEvent(directed);
      expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
    });
  });
});

// 2026-09-29: a chat turn posts or refreshes a remediation suggestion only when
// the engine suggested a fix THIS turn resting on an evidence-backed
// hypothesis. Every turn used to run the refresh, and a keyword ("5xx",
// "error", "deploy") in any finding produced a canned "Roll the origin back to
// the last known-good release to stop the bleed now." fast fix.
describe('ChatReactionService: remediation suggestions come only from Beacon\'s own evidence-backed output', () => {
  type Svc = { onEvent(e: DomainEvent): Promise<void> };
  const ROOT_CAUSE = 'Release v2.3.1 of web-edge exhausted the origin connection pool.';
  const DURABLE = 'Raise the origin pool limit in the web-edge config.';

  const suggestionsIn = (events: FakeEvent[]) => events.filter((e) => e.type === 'remediation.proposed');
  const remediationWidgetIn = (events: FakeEvent[]) =>
    events.filter((e) => e.type.startsWith('agent.widget.') && e.payload.widgetId === 'w-remediation');
  /** The Investigation status card as it stands after the turn. */
  const statusCard = (events: FakeEvent[]) => {
    const last = [...events].reverse().find((e) => e.type === 'agent.widget.executed' && e.payload.widgetId === 'w-status')!;
    const lines = ((last.payload.data as { lines: Array<{ message: string }> }).lines ?? []).map((l) => l.message);
    return { lines, sourceSeqs: last.payload.sourceSeqs as number[] };
  };
  const READ_P99 = { kind: 'query', source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'origin/p99' } as const;

  beforeEach(() => {
    mockAnswerDirectedMessage.mockReset();
    orgRow.chatQuestionGraceMs = null;
  });

  it('a turn that only posts a finding full of the old keywords posts no suggestion and leaves the widget alone', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.finding({ text: '5xx error spike right after the deploy, likely a regression.', resource: 'cloudfront/5xxErrorRate' });
      return { text: 'The 5xx rate jumped right after the 14:02 deploy.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what happened at 14:02?', 0));

    expect(events.find((e) => e.type === 'agent.message')).toBeDefined();
    expect(suggestionsIn(events)).toEqual([]);
    expect(remediationWidgetIn(events)).toEqual([]);
    expect(JSON.stringify(events)).not.toMatch(/Roll the origin back/);
  });

  it('a turn that raises a hypothesis without suggesting a fix posts no suggestion', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      return { text: 'Most likely the pool.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what is the cause?', 0));

    expect(events.find((e) => e.type === 'agent.hypothesis.raised')).toBeDefined();
    expect(suggestionsIn(events)).toEqual([]);
    expect(remediationWidgetIn(events)).toEqual([]);
  });

  it('a fix Beacon suggests on an evidence-backed hypothesis becomes the durable suggestion, and its claim reads as the hypothesis', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'query', source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'origin/p99' });
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge service config.', status: 'proposed' });
      return { text: 'I suggested raising the pool limit.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what should we do?', 0));

    const hyp = events.find((e) => e.type === 'agent.hypothesis.raised')!;
    const raw = events.find((e) => e.type === 'agent.remediation.proposed')!;
    // The suggestion lands after the hypothesis it rests on.
    expect(raw.seq).toBeGreaterThan(hyp.seq);

    const lanes = suggestionsIn(events);
    expect(lanes).toHaveLength(1); // only the new suggestion, no "nothing to suggest yet" line
    expect(lanes[0].payload).toMatchObject({ track: 'production-mitigation', kind: 'action', description: DURABLE, rootCause: ROOT_CAUSE });

    const claim = events.find((e) => e.type === 'claim.staged')!;
    expect(claim.payload.statement).toBe(ROOT_CAUSE);
    expect(String(claim.payload.statement)).not.toMatch(/seq/i);
    expect(claim.payload.provenance).toEqual([{ sourceType: 'hypothesis', sourceSeq: hyp.seq, quote: ROOT_CAUSE }]);
    // The suggestion cites the claim, as the admission gate reads it.
    expect(lanes[0].payload.provenance).toEqual([{ sourceType: 'hypothesis', sourceSeq: claim.seq, quote: ROOT_CAUSE }]);
    expect(remediationWidgetIn(events).map((e) => e.type)).toEqual(['agent.widget.requested', 'agent.widget.executed']);
  });

  it('a temporary action Beacon suggests with its blast radius and undo becomes the fast fix, in its own words', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate(READ_P99);
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      ports.proposal({
        description: 'Go back to web-edge v2.3.0.',
        dryRunPreview: 'Touches the web-edge deployment.',
        status: 'proposed',
        temporary: true,
        blastRadius: 'Checkout traffic for about a minute.',
        undo: 'Deploy v2.3.1 again.',
      });
      return { text: 'Going back to v2.3.0 would stop it now.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, how do we stop the errors now?', 0));

    const lanes = suggestionsIn(events);
    expect(lanes).toHaveLength(1);
    expect(lanes[0].payload).toMatchObject({
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Go back to web-edge v2.3.0.',
      blastRadius: 'Checkout traffic for about a minute.',
      undo: 'Deploy v2.3.1 again.',
      temporary: true,
    });
  });

  it('a fix resting on a hypothesis whose evidence is a query that just failed is not suggested', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'query-failed', source: 'aws', operation: 'describeServices', resource: 'ecs/service', error: 'not emulated' });
      ports.hypothesis({ statement: 'the ECS service is the root cause', confidence: 0.6, evidence: ['ecs/service'] });
      ports.proposal({ description: 'Restart the ECS service.', dryRunPreview: 'Touches the ECS service.', status: 'proposed' });
      return { text: 'Maybe restart it.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what should we do?', 0));

    expect(events.find((e) => e.type === 'agent.remediation.proposed')).toBeDefined();
    expect(suggestionsIn(events)).toEqual([]);
    expect(remediationWidgetIn(events)).toEqual([]);
    // The status card does not call it Beacon's suggested fix either.
    const card = statusCard(events);
    expect(card.lines.some((l) => l.startsWith('Suggested fix'))).toBe(false);
    expect(card.lines.join('\n')).not.toMatch(/Restart the ECS service/);
    expect(card.lines).toContain('Phase: hypothesis formed');
  });

  it('a fix resting on a hypothesis that cites a resource Beacon never read is not suggested anywhere', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      // Beacon read p99, then cited something it never read.
      ports.narrate(READ_P99);
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.8, evidence: ['deploy/changes'] });
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' });
      return { text: 'Raise the pool limit.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what should we do?', 0));

    expect(events.find((e) => e.type === 'agent.remediation.proposed')).toBeDefined();
    expect(suggestionsIn(events)).toEqual([]);
    expect(remediationWidgetIn(events)).toEqual([]);
    expect(statusCard(events).lines.some((l) => l.startsWith('Suggested fix'))).toBe(false);
  });

  it('the status card names Beacon\'s evidence-backed fix, with this turn\'s hypothesis and the one the fix rests on as its sources', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate(READ_P99);
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' });
      return { text: 'Raise the pool limit.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what should we do?', 0));

    // The read lands before the hypothesis that cites it.
    const query = events.find((e) => e.type === 'agent.query')!;
    const hyp = events.find((e) => e.type === 'agent.hypothesis.raised')!;
    expect(query.seq).toBeLessThan(hyp.seq);
    const card = statusCard(events);
    expect(card.lines).toContain('Phase: fix suggested');
    expect(card.lines).toContain(`Current hypothesis: ${ROOT_CAUSE}`);
    expect(card.lines).toContain(`Suggested fix (apply outside Landfall): ${DURABLE}`);
    expect(card.sourceSeqs).toEqual([hyp.seq]);
  });

  it('a suggestion Beacon made on nothing, or another investigator\'s, is not named on Beacon\'s status card or restated to the model as the suggested fix', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'Still looking.', result: {}, wallMs: 1 });
    const { svc, events } = makeDeps();
    // An earlier Beacon suggestion resting on a hypothesis with no read behind it.
    events.push(
      { seq: 0, type: 'agent.hypothesis.raised', actorType: 'system', actorId: 'diagnosis-agent', payload: { statement: 'The CDN is at fault.', confidence: 0.4, evidence: ['cdn/errors'] } },
      { seq: 1, type: 'agent.remediation.proposed', actorType: 'system', actorId: 'diagnosis-agent', payload: { description: 'Purge the CDN cache.', dryRunPreview: 'x', status: 'proposed' } },
    );

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, anything new?', 2));

    const card = statusCard(events);
    expect(card.lines.some((l) => l.startsWith('Suggested fix'))).toBe(false);
    expect(card.lines).toContain('Phase: hypothesis formed');
    const call = mockAnswerDirectedMessage.mock.calls[0][2] as { knownSoFar?: string };
    expect(call.knownSoFar).not.toMatch(/Purge the CDN cache/);

    // Ravi's own suggestion stays in what the model starts from (it is his,
    // attributed on the timeline), but it is not Beacon's card to name.
    mockAnswerDirectedMessage.mockClear();
    events.push({ seq: 5, type: 'edge.action.proposed', actorType: 'human', actorId: 'user-ravi', payload: { description: 'Fail over to the replica.', displayName: 'Ravi' } });
    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what about the replica?', 6));

    const call2 = mockAnswerDirectedMessage.mock.calls[0][2] as { knownSoFar?: string };
    expect(call2.knownSoFar).toMatch(/Fail over to the replica/);
    expect(statusCard(events).lines.some((l) => l.startsWith('Suggested fix'))).toBe(false);
  });

  it('#1032 parity: a hypothesis citing only a refused read is marked unsupported, and a fix on it is not suggested', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      ports.narrate({ kind: 'denied', source: 'cloudwatch', operation: 'describeAlarms', resource: 'cloudwatch/alarms' });
      ports.hypothesis({ statement: 'an alarm misfired', confidence: 0.5, evidence: ['cloudwatch/alarms'] });
      ports.proposal({ description: 'Silence the alarm.', dryRunPreview: 'Touches the alarm.', status: 'proposed' });
      return { text: 'Possibly the alarm.', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what now?', 0));

    const hyp = events.find((e) => e.type === 'agent.hypothesis.raised')!;
    expect(hyp.payload).toMatchObject({ evidence: [], evidenceDenied: ['cloudwatch/alarms'], unsupported: true });
    expect(suggestionsIn(events)).toEqual([]);
  });

  it('a suggestion someone posted under Beacon\'s event type is not Beacon\'s: the next Beacon turn does not promote it', async () => {
    mockAnswerDirectedMessage.mockImplementation(async (_ctx, ports) => {
      // Beacon does suggest something this turn, so the refresh runs...
      ports.narrate(READ_P99);
      ports.hypothesis({ statement: ROOT_CAUSE, confidence: 0.7, evidence: ['origin/p99'] });
      ports.proposal({ description: DURABLE, dryRunPreview: 'Touches the web-edge config.', status: 'proposed' });
      return { text: 'ok', result: {}, wallMs: 1 };
    });
    const { svc, events } = makeDeps();
    // ...after Dana posted a "temporary" suggestion through the public route.
    events.push({
      seq: 0,
      type: 'agent.remediation.proposed',
      actorType: 'human',
      actorId: 'user-dana',
      payload: { description: 'Delete the cache cluster.', dryRunPreview: 'x', temporary: true, blastRadius: 'all', undo: 'none' },
    });

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what should we do?', 1));

    const lanes = suggestionsIn(events);
    expect(lanes.map((e) => e.payload.track)).toEqual(['production-mitigation']);
    expect(JSON.stringify(lanes)).not.toMatch(/Delete the cache cluster/);
    // Nor does Beacon's status card name it.
    expect(statusCard(events).lines.join('\n')).not.toMatch(/Delete the cache cluster/);
  });

  it('a failed turn posts an honest miss and no remediation refresh', async () => {
    mockAnswerDirectedMessage.mockRejectedValue(new Error('model unavailable'));
    const { svc, events } = makeDeps();
    events.push({ seq: 0, type: 'agent.finding', actorType: 'system', actorId: 'diagnosis-agent', payload: { text: '5xx after deploy', resource: 'cloudfront/5xxErrorRate' } });

    await (svc as unknown as Svc).onEvent(humanChatEvent('Beacon, what is going on?', 1));

    expect(events.find((e) => e.type === 'agent.message')?.payload.disclosedAsTemplated).toBe(true);
    expect(suggestionsIn(events)).toEqual([]);
    expect(remediationWidgetIn(events)).toEqual([]);
  });
});

describe('ChatReactionService: the AI guard (specs/20261010-cost-guardrails, finding 4)', () => {
  beforeEach(() => mockAnswerDirectedMessage.mockReset());
  const onEvent = (svc: unknown, text: string) => (svc as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent(text, 0));
  const reservation = () => ({ id: 'row-1', kind: 'chat', settle: jest.fn(async () => undefined), markFailed: jest.fn(async () => undefined) });

  it('makes NO reservation when the setup before the model call fails: nothing is left reserved to count against the cap', async () => {
    const guard = { reserve: jest.fn(async () => reservation()), buildBudget: jest.fn(() => ({})) };
    const { svc, signals } = makeDeps({}, guard);
    (signals.incidentCatalog as jest.Mock).mockRejectedValue(new Error('catalog down')); // fails inside react(), before the model call
    await onEvent(svc, 'Beacon, what is wrong?');
    expect(guard.reserve).not.toHaveBeenCalled();
    expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
  });

  it('reserves once, immediately before the model call, with the budget attached', async () => {
    const r = reservation();
    const guard = { reserve: jest.fn(async () => r), buildBudget: jest.fn(() => ({ maxModelCalls: 3 })) };
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'fine', result: {}, wallMs: 1 });
    const { svc } = makeDeps({}, guard);
    await onEvent(svc, 'Beacon, what is wrong?');
    expect(guard.reserve).toHaveBeenCalledTimes(1);
    expect(guard.reserve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'chat', incidentId: 'inc-1' }));
    expect(mockAnswerDirectedMessage).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ budget: { maxModelCalls: 3 } }));
  });

  it('a failed model call marks the reservation failed, so it is not left as a run that is still going', async () => {
    const r = reservation();
    mockAnswerDirectedMessage.mockRejectedValue(new Error('bedrock down'));
    const { svc } = makeDeps({}, { reserve: jest.fn(async () => r), buildBudget: jest.fn(() => ({})) });
    await onEvent(svc, 'Beacon, what is wrong?');
    expect(r.markFailed).toHaveBeenCalledTimes(1);
  });

  it('a turn the budget stopped posts the stop reason as a template notice, never as the model\'s answer, and is not marked failed (finding 10)', async () => {
    const r = reservation();
    const stopped = Object.assign(new Error('Stopped: this run reached its limit of 40 model calls.'), {
      name: 'AgentBudgetStoppedError',
      stopped: { code: 'max_model_calls', message: 'Stopped: this run reached its limit of 40 model calls.' },
    });
    mockAnswerDirectedMessage.mockRejectedValue(stopped);
    const { svc, events } = makeDeps({}, { reserve: jest.fn(async () => r), buildBudget: jest.fn(() => ({})) });
    await onEvent(svc, 'Beacon, what is wrong?');
    const replies = events.filter((e) => e.type === 'agent.message');
    expect(replies).toHaveLength(1);
    expect(replies[0]!.payload).toMatchObject({ text: stopped.message, synthesized: false, disclosedAsTemplated: true });
    expect(r.markFailed).not.toHaveBeenCalled();
    // No "I hit an error" or "couldn't put together an answer" beside it.
    expect(JSON.stringify(replies)).not.toMatch(/hit an error|clear answer/);
  });

  it('a refusal posts the specific reason as a template notice and never calls the engine', async () => {
    const { AiGuardrailException } = jest.requireActual('../ai-guardrails/ai-guardrail.exception');
    const guard = { reserve: jest.fn(async () => { throw new AiGuardrailException({ ok: false, code: 'org_daily_cap', status: 429, message: 'Daily limit reached.' }); }) };
    const { svc, events } = makeDeps({}, guard);
    await onEvent(svc, 'Beacon, what is wrong?');
    expect(mockAnswerDirectedMessage).not.toHaveBeenCalled();
    const reply = events.find((e) => e.type === 'agent.message');
    expect(reply?.payload).toMatchObject({ text: 'Daily limit reached.', synthesized: false, disclosedAsTemplated: true });
  });
});
