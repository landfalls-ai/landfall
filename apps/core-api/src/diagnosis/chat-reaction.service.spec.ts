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

jest.mock('@landfall/persistence', () => ({
  orgByTenantId: jest.fn(async () => ({ slug: 'acme', name: 'Acme' })),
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
}

function makeFakeIncidents() {
  const events: FakeEvent[] = [];
  const incidents = {
    getTimeline: jest.fn(async () => events.map((e) => ({ ...e }))),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (events.some((e) => e.seq === dto.expectedSeq)) {
        const { ConflictException } = await import('@nestjs/common');
        throw new ConflictException('seq taken');
      }
      events.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
      return { seq: dto.expectedSeq, type: dto.type, payload: dto.payload };
    }),
    getState: jest.fn(async () => ({ state: { status: 'open' } })),
  } as unknown as IncidentsService;
  return { incidents, events };
}

function makeDeps(chatReaction: Partial<{ alwaysReply: boolean }> = {}) {
  const { incidents, events } = makeFakeIncidents();
  const bus = { subscribe: jest.fn() } as unknown as EventBus;
  const prisma = {} as unknown as PrismaService;
  const config = {
    // 2026-09-13: `alwaysReply` defaults to true in AppConfigService (Beacon
    // answers every message); a test that wants the old explicit-address gate
    // passes `{ alwaysReply: false }`.
    chatReaction: { enabled: true, maxPerMin: 6, mention: '@agent', alwaysReply: true, ...chatReaction },
    diagnosisRunTimeoutMs: 30_000,
  } as unknown as AppConfigService;
  const signals = {
    listPlugins: jest.fn(async () => []),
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
  const svc = new ChatReactionService(bus, incidents, prisma, config, signals, admission, orgMemory, widgetBuild, rateWindow, modelProvider);
  return { svc, incidents, events, config, rateWindow };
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
  });

  it('2026-09-13: calls the engine for a bare question too — Beacon answers every message by default', async () => {
    mockAnswerDirectedMessage.mockResolvedValue({ text: 'Checkout is healthy.', result: {}, wallMs: 5 });
    const { svc } = makeDeps();
    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('is checkout healthy?', 0));
    expect(mockAnswerDirectedMessage).toHaveBeenCalledTimes(1);
  });

  it('with CHAT_REACTION_ALWAYS_REPLY=false, does NOT call the engine for a message that fails the directed-address gate (bare question, no "Beacon"/@agent)', async () => {
    const { svc } = makeDeps({ alwaysReply: false });
    await (svc as unknown as { onEvent(e: DomainEvent): Promise<void> }).onEvent(humanChatEvent('is checkout healthy?', 0));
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
});
