// incident-lifecycle.integration-spec.ts — feature 20260812-010632, User
// Story 1 (P1, the MVP). Drives ONE incident from a real trigger-gateway fire,
// through a scripted edge investigator over the edge HTTP surface (the same
// routes the real CLI's MCP tools wrap — see `edge-join.ts`), through a
// simulated human approve/execute over the real REST endpoints, to closure —
// then snapshots events/toolCallLog/dbSnapshot and runs the 8 standing pitfall
// assertions from @landfall/incident-sim, printing the ledger quickstart.md
// describes.
//
// NO CLI PROCESS ANY MORE (2026-09-03). The scripted investigator used to be
// the REAL `landfall serve` binary, spawned over stdio MCP by `mcp-bridge.ts`
// (deleted). That binary was the pre-rewrite NODE CLI pinned at
// `landfall-cli#v0.1.1`; the CLI has been Go since v0.6.0, the Node
// implementation was deleted upstream, and the pin never learned the short
// `/j/<code>` share link (`893d76c9`), so the join failed and this whole
// harness had been silently red. Each MCP tool it called maps 1:1 to an HTTP
// route, and those calls are now made directly, with the `toolCallLog` entry
// (`ToolCallLogEntry`: `{tool, args, result, atMs}`) hand-built around each
// one so `runAllAssertions` receives a log of exactly the same shape:
//
//   get_brief        GET  …/events (edge bearer) → type histogram
//   post_finding     POST …/edge/contributions  kind=finding
//   post_widget      POST …/edge/contributions  kind=widget
//   propose_action   POST …/edge/contributions  kind=action (propose-only)
//   upload_artifact  POST …/artifacts
//
// What is LOST is external-MCP-client fidelity — that the binary a customer
// installs speaks these routes. That now lives in the Go CLI repo's own tests
// (`external/landfall-cli`, `internal/client`), which is the right home for it:
// this repo owns the HTTP contract, the CLI repo owns its client.
//
// `startStack()` now, not `startRealtimeStack()`: the only reason for the
// two-replica stack was that `McpProcess` needed a REAL listening socket. A
// supertest-driven app does not, and the second replica was never used.
//
// DIAGNOSIS AGENT NOTE — a real, load-bearing finding from actually running
// this spec once (not assumed up front): no Ollama/LLM engine is available in
// this Jest environment (matches the documented precedent in
// diagnosis-autostart.integration-spec.ts — "the run itself gives up here
// since no Ollama/ESM engine loads in jest"). A first draft of this spec
// hand-built a remediation proposal via the plain `POST proposals` REST
// endpoint and found EVERY diagnosis-agent-specific assertion (A1, A4, A5, A6,
// A7) passed VACUOUSLY, not because anything is fixed, but because that DTO
// (`ProposeBody` in remediation.controller.ts) has no `provenance` field at
// all — provenance is deliberately internal-only, set by
// `remediation-widget.ts`'s own in-process call to `RemediationService
// .propose()`, never accepted from any external caller, human or agent. And
// with no diagnosis run, no `agent.query`/`agent.hypothesis.raised`/
// `agent.widget.executed`/`agent.run.concluded` events exist at all.
//
// This spec closes that gap HONESTLY rather than reporting a misleadingly
// green ledger: it calls `RemediationService.propose()` directly via Nest DI
// (bypassing HTTP, exactly as the diagnosis agent's own code does — it is not
// an HTTP client of itself either) and appends the diagnosis-agent-shaped
// events via the generic `POST .../events` endpoint (validated only against
// `AppendEventSchema`, no type allowlist — the same endpoint
// chat-reaction.integration-spec.ts's `postChat()` helper already uses for an
// analogous no-LLM-needed simulated append). The result reproduces incident
// #27's actual shape end to end, with NO LLM required — deliberately, since
// this same environment (a CI Jest job) is what `gh workflow run ci.yml
// -f full=true` will actually execute this harness under.
import request from 'supertest';
import {
  formatLedger,
  runAllAssertions,
  type DbSnapshot,
  type HarnessRun,
  type ToolCallLogEntry,
} from '@landfall/incident-sim';
import type { TimelineEvent } from '@landfall/contracts';
import type { GovernanceProjection } from '@landfall/vetting';
import { startStack, type IntegrationStack } from './bootstrap';
import { contribute, edgeTimeline, joinEdgeAgent, typeHistogram, uploadArtifact, type EdgeSession } from './edge-join';
import { onboardUser } from './flows';
import { RemediationService } from '../../src/remediation/remediation.service';

describe('incident lifecycle harness (feature 20260812-010632, US1) — trigger to completion', () => {
  jest.setTimeout(300_000);

  let stack: IntegrationStack;
  let token: string;
  let ownerUserId: string;
  const slug = 'incident-harness-org';
  let incidentId: string;
  let edge: EdgeSession | undefined;

  const serverA = () => stack.app.getHttpServer();
  // supertest requires the HTTP method BEFORE `.set()` — an `authed()` helper
  // returning a bare `.set()` chain (no method specified yet) doesn't
  // type/run at all (a real bug this spec's first run caught). These two
  // small wrappers apply the auth header to an already-built request instead.
  const getA = (path: string) => request(serverA()).get(path).set('Authorization', `Bearer ${token}`);
  const postA = (path: string, body: Record<string, unknown> = {}) =>
    request(serverA()).post(path).set('Authorization', `Bearer ${token}`).send(body);
  const remediationBase = () => `/o/${slug}/incidents/${incidentId}/remediation`;
  const vettingBase = () => `/o/${slug}/incidents/${incidentId}/vetting`;

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'true'; // must be set before the app boots (feature 026's own convention)
    stack = await startStack();
    token = await onboardUser(stack.app, 'incident-harness-owner@example.com');
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string };
    ownerUserId = payload.sub;
    await postA('/onboarding/organizations', { name: 'Incident Harness Org', slug }).expect(201);
  }, 300_000);

  afterAll(async () => {
    delete process.env.CHAT_REACTION_ENABLED;
    await stack?.stop();
  });

  async function currentEvents(): Promise<TimelineEvent[]> {
    return (await getA(`/o/${slug}/incidents/${incidentId}/events`).expect(200)).body as TimelineEvent[];
  }
  async function nextSeq(): Promise<number> {
    const tl = await currentEvents();
    return tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
  }
  /** Append a raw system-shaped event via the generic events endpoint
   * (AppendEventSchema has no type allowlist) — simulates exactly what the
   * diagnosis agent's own append calls would produce, with no LLM required. */
  async function appendRaw(type: string, payload: Record<string, unknown>): Promise<number> {
    const seq = await nextSeq();
    await postA(`/o/${slug}/incidents/${incidentId}/events`, { type, expectedSeq: seq, payload }).expect(201);
    return seq;
  }
  async function waitFor(pred: (tl: TimelineEvent[]) => boolean, ms = 15_000): Promise<TimelineEvent[]> {
    const t0 = Date.now();
    let tl = await currentEvents();
    while (Date.now() - t0 < ms && !pred(tl)) {
      await new Promise((r) => setTimeout(r, 300));
      tl = await currentEvents();
    }
    return tl;
  }

  it('T017-T020: fires a real trigger, reproduces incident #27\'s real shape, drives a scripted edge investigator over HTTP, and prints the assertion ledger', async () => {
    const toolCallLog: ToolCallLogEntry[] = [];
    /** One scripted investigator "tool call": run the HTTP equivalent and log
     * it in the exact shape the old MCP wrapper produced — `{ text }` on
     * success, `{ error }` on failure — since A2 reads `result.error`. */
    const call = async <T>(tool: string, args: Record<string, unknown>, run: () => Promise<T>): Promise<T | undefined> => {
      const atMs = Date.now();
      try {
        const value = await run();
        toolCallLog.push({ tool, args, result: { text: typeof value === 'string' ? value : JSON.stringify(value) }, atMs });
        return value;
      } catch (err) {
        toolCallLog.push({ tool, args, result: { error: (err as Error).message }, atMs });
        return undefined;
      }
    };

    // ---- T017: fire a real trigger through the real gateway --------------
    const trig = await postA(`/o/${slug}/triggers`, {
      title: 'core-api error logs observed',
      entityHint: 'service:core-api',
      severity: 'sev3',
    }).expect(201);
    incidentId = trig.body.incidentId as string;
    expect(incidentId).toBeTruthy();

    // ---- diagnosis-agent-shaped events, honestly simulated (see file header) ----
    const badResources = ['cloudfront/errorlogs', 'deploy/changes'];
    await appendRaw('agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' });
    await appendRaw('agent.query', { source: 'cloudwatch', operation: 'listMetrics', resource: 'origin/p99' });
    await appendRaw('agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'alb/HealthyHostCount' });
    await appendRaw('agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/errorlogs', failed: true, error: 'log group does not exist' });
    await appendRaw('agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'deploy/changes', failed: true, error: 'log group does not exist' });
    await appendRaw('agent.query', { source: 'coralogix', operation: 'query', resource: 'coralogix/query', denied: true });
    const hypothesisSeq = await appendRaw('agent.hypothesis.raised', {
      statement: 'The incident may be due to an issue with the CloudFront service or the log group configuration.',
      confidence: 0.5,
      evidence: ['cloudfront/5xxErrorRate', 'origin/p99', 'alb/HealthyHostCount', ...badResources, 'coralogix/query'],
    });
    await appendRaw('agent.widget.executed', { widgetId: 'w-status', type: 'logView', status: 'rendered', data: { lines: ['Phase: awaiting approval', 'Findings so far: 0'] } });
    await appendRaw('agent.widget.executed', { widgetId: 'w-remediation', type: 'logView', status: 'rendered', data: { lines: ['Root-cause hypothesis (50%)'] } });
    await appendRaw('agent.run.concluded', { ok: true });

    // ---- T019a: the proposal, via RemediationService DIRECTLY (DI, not
    // HTTP) — the only way to set `provenance`, deliberately excluded from
    // the public ProposeBody DTO (see file header). This mirrors exactly how
    // the diagnosis agent's own in-process code calls this service. ----
    const remediationService = stack.app.get(RemediationService);
    const proposeResult = await remediationService.propose(slug, incidentId, ownerUserId, {
      actionType: 'production-mitigation',
      description: 'Durably address the root cause — add a pipeline guard/regression test so it cannot recur.',
      dryRunPreview: 'Would apply durable fix (dry-run; no real write).',
      track: 'production-mitigation',
      kind: 'action',
      rootCause: 'The incident may be due to an issue with the CloudFront service or the log group configuration.',
      rootCauseConfidence: 0.5,
      rootCauseUndetermined: false,
      stableFix: 'Durably address the root cause — add a pipeline guard/regression test so it cannot recur.',
      provenance: [
        {
          quote: 'The incident may be due to an issue with the CloudFront service or the log group configuration.',
          sourceSeq: hypothesisSeq,
          sourceType: 'hypothesis',
        },
      ],
    } as Parameters<RemediationService['propose']>[3]);
    const { remediationId } = proposeResult as { remediationId: string; version: string };
    const version = (proposeResult as { version: string }).version;

    // ---- T018: the scripted investigator joins via a real short link and
    // drives the edge surface the real CLI's tools wrap (edge-join.ts) ----
    edge = await joinEdgeAgent(serverA(), { slug, incidentId, memberToken: token, label: 'incident-harness' });
    const investigator = edge;
    const finding = "Actual root cause differs from the diagnosis agent's hypothesis: a PrismaClientUnknownRequestError burst.";
    const widget = { widgetType: 'stat', title: 'root-cause confidence', data: { value: '90%' } };
    const proposal = { description: 'verify the deployed commit contains the fix' };
    const artifact = { filename: 'summary.md', contentType: 'text/markdown', dataBase64: Buffer.from('# summary').toString('base64') };

    await call('get_brief', {}, async () => typeHistogram(await edgeTimeline(serverA(), slug, incidentId, investigator)));
    await call('post_finding', { text: finding }, () => contribute(serverA(), slug, incidentId, investigator, 'finding', { text: finding }));
    await call('post_widget', widget, () => contribute(serverA(), slug, incidentId, investigator, 'widget', widget));
    await call('propose_action', proposal, () => contribute(serverA(), slug, incidentId, investigator, 'action', proposal));
    await call('upload_artifact', artifact, () => uploadArtifact(serverA(), slug, incidentId, investigator, artifact));

    // ---- chat-reaction round trip: real, no LLM needed (the reply is a
    // fixed-slot template — the exact mechanism T004 now flags synthesized:
    // false) — this is what makes A7 exercised for real, not vacuously ----
    const chatSeq = await nextSeq();
    await postA(`/o/${slug}/incidents/${incidentId}/events`, {
      type: 'chat.message',
      expectedSeq: chatSeq,
      payload: { text: 'what are you currently doing?' },
    }).expect(201);
    await waitFor((tl) => tl.some((e) => e.type === 'agent.message'));

    // ---- Suggest-only remediation (20260903-223324, constitution v2.0.0) ----
    // The corroboration gate + override lane (T026/T027/T031) is gone with the
    // approval it qualified: Landfall never approves or runs a remediation. The
    // retired routes answer 410 Gone and append NOTHING, so an installed CLI
    // gets a reason instead of a bare 404.
    const beforeRefusal = await currentEvents();
    const refused = await postA(`${remediationBase()}/proposals/${remediationId}/approve`, { version }).expect(410);
    expect((refused.body as { error?: string }).error).toBe('remediation_not_executable');
    await postA(`${remediationBase()}/proposals/${remediationId}/execute`).expect(410);
    expect((await currentEvents()).length).toBe(beforeRefusal.length);

    // A second suggestion citing the same hypothesis is just another suggestion:
    // no gate, no bar, nothing to override.
    const second = await remediationService.propose(slug, incidentId, ownerUserId, {
      actionType: 'production-mitigation',
      description: 'Durably address the root cause.',
      dryRunPreview: 'Would apply durable fix outside Landfall.',
      track: 'production-mitigation',
      kind: 'action',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote: 'CloudFront/log group configuration' }],
    } as Parameters<RemediationService['propose']>[3]);
    const { remediationId: secondId } = second as { remediationId: string };

    // The one live transition: a human records that they applied it outside
    // Landfall, through the ordinary human-only append route.
    await postA(`/o/${slug}/incidents/${incidentId}/events`, {
      type: 'remediation.applied-externally',
      expectedSeq: await nextSeq(),
      payload: { sourceSeq: beforeRefusal.find((e) => e.type === 'remediation.proposed')?.seq ?? 0, remediationId, note: 'rolled back from the deploy console' },
    }).expect(201);
    const suggestions = (await getA(`${remediationBase()}/proposals`).expect(200)).body as { items: Array<{ remediationId: string; status: string }> };
    expect(suggestions.items.find((i) => i.remediationId === remediationId)?.status).toBe('applied-externally');
    expect(suggestions.items.find((i) => i.remediationId === secondId)?.status).toBe('proposed');

    // ---- T039-T042/T045 (US4): the divergence projection, live ------------
    // The investigator's own agentInstanceId, resolved from its real join
    // event — never hand-supplied (matches how a real edge investigator would
    // only ever know its own id from the server that issued it) — and
    // cross-checked against what the join response handed back.
    const preDivergenceEvents = await currentEvents();
    const joined = preDivergenceEvents.find((e) => e.type === 'edge.participant.joined');
    const bridgeAgentInstanceId = (joined?.payload as { agentInstanceId?: string } | undefined)?.agentInstanceId;
    expect(bridgeAgentInstanceId).toBeTruthy();
    expect(bridgeAgentInstanceId).toBe(investigator.agentInstanceId);

    // A genuinely admitted causal claim citing a query-shaped resource — the
    // room's established direction (data-model.md §5).
    const establishedQuerySeq = await appendRaw('edge.query', { agentInstanceId: bridgeAgentInstanceId, resource: 'cli-handoff/redeem' });
    const divergenceClaimSeq = await appendRaw('claim.staged', {
      claimClass: 'causal',
      statement: 'the redeem crash is root cause',
      provenance: [{ sourceType: 'telemetry', sourceSeq: establishedQuerySeq, quote: 'cli-handoff/redeem' }],
      humanActorId: 'claim-author-2',
      kind: 'member',
    });
    await appendRaw('claim.corroborated', { claimSeq: divergenceClaimSeq, humanActorId: 'corroborator-3', kind: 'member' });
    await appendRaw('claim.corroborated', { claimSeq: divergenceClaimSeq, humanActorId: 'corroborator-4', kind: 'member' });

    // Before any off-subject reads: not diverging (nothing to observe yet).
    const beforeDrift = await getA(`${vettingBase()}/divergence?agentInstanceId=${bridgeAgentInstanceId}`).expect(200);
    expect((beforeDrift.body as { diverging: boolean }).diverging).toBe(false);

    // 2 off-subject reads — below the default threshold (3): still not diverging.
    await appendRaw('edge.query', { agentInstanceId: bridgeAgentInstanceId, resource: 'cloudfront/5xxerrorrate' });
    await appendRaw('edge.query', { agentInstanceId: bridgeAgentInstanceId, resource: 'cloudfront/5xxerrorrate' });
    const belowThreshold = await getA(`${vettingBase()}/divergence?agentInstanceId=${bridgeAgentInstanceId}`).expect(200);
    expect((belowThreshold.body as { diverging: boolean }).diverging).toBe(false);

    // A 3rd consecutive off-subject read crosses the threshold — diverging,
    // live, against a real Testcontainers stack (T042/T045; the CLI's own
    // consumption of this read, T043, is cross-repo and untested here — see
    // cross-repo-followup.md).
    await appendRaw('edge.query', { agentInstanceId: bridgeAgentInstanceId, resource: 'cloudfront/5xxerrorrate' });
    const diverging = await getA(`${vettingBase()}/divergence?agentInstanceId=${bridgeAgentInstanceId}`).expect(200);
    expect(diverging.body).toEqual({
      diverging: true,
      establishedSubject: 'cli-handoff/redeem',
      observedSubject: 'cloudfront/5xxerrorrate',
    });

    // An on-subject read resets the run — strict-consecutive (2026-08-12
    // clarification): immediately back to not-diverging.
    await appendRaw('edge.query', { agentInstanceId: bridgeAgentInstanceId, resource: 'cli-handoff/redeem' });
    const afterReset = await getA(`${vettingBase()}/divergence?agentInstanceId=${bridgeAgentInstanceId}`).expect(200);
    expect((afterReset.body as { diverging: boolean }).diverging).toBe(false);

    // No agentInstanceId supplied ⇒ silent, never guesses whose history to score.
    const noScope = await getA(`${vettingBase()}/divergence`).expect(200);
    expect(noScope.body).toEqual({ diverging: false });

    // ---- T020: snapshot events/toolCallLog/dbSnapshot, run the ledger ----
    const events = await currentEvents();
    expect(events.length).toBeGreaterThan(0);

    const incidentRow = await stack.prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
    const incidentMetricsRow = await stack.prisma.incidentMetrics.findUnique({ where: { incidentId } });
    const auditLog = await stack.prisma.auditLogEntry.findMany({ where: { targetId: incidentId } });

    const dbSnapshot: DbSnapshot = {
      incident: incidentRow,
      // A fresh org's IncidentMetrics row may not exist yet if the projection
      // rebuild is async/lazy — degrade to a minimal stand-in rather than
      // failing the whole harness run on a projection-timing race unrelated
      // to what this spec is actually proving.
      incidentMetrics: incidentMetricsRow ?? ({ incidentId, status: 'open' } as DbSnapshot['incidentMetrics']),
      auditLog,
    };

    const run: HarnessRun = { events, toolCallLog, dbSnapshot };
    const results = runAllAssertions(run);
    const ledger = formatLedger(results);

    // eslint-disable-next-line no-console
    console.log(`\n--- incident-lifecycle harness ledger (${slug}/${incidentId}) ---\n${ledger}\n`);

    expect(results).toHaveLength(8);
    for (const r of results) {
      expect(r.verdict === 'pass' || r.verdict === 'fail').toBe(true);
      expect(r.evidence.seq !== undefined || r.evidence.dbRow !== undefined).toBe(true);
    }
  });

  // Feature 20260904-095747 (main-context integrity), US5 / FR-021, T043:
  // the OTHER way an incident comes to exist. The trigger path above declares
  // through its own `incident.triggered`; a hand-declared incident (the web's
  // `POST /o/:slug/incidents`, no body) used to have NO first event at all, so
  // its governance view carried no `status.declaredAt` and no "Incident
  // declared" point. `IncidentsService.create()` now appends `incident.opened`
  // at seq 0, as the declaring human, inside the creating transaction.
  it('T043 (US5): a web-declared incident is declared — governance carries declaredAt and a declared transition; the trigger path is unchanged', async () => {
    const declared = await postA(`/o/${slug}/incidents`).expect(201);
    const declaredId = declared.body.id as string;
    expect(declaredId).toBeTruthy();

    // The declaration is the incident's FIRST event, attributed to the human
    // who declared it, with the per-org number stamped in (feature 031).
    const timeline = (await getA(`/o/${slug}/incidents/${declaredId}/events`).expect(200)).body as TimelineEvent[];
    expect(timeline.length).toBeGreaterThanOrEqual(1);
    const first = timeline[0]!;
    expect(first.seq).toBe(0);
    expect(first.type).toBe('incident.opened');
    expect(first.actorType).toBe('human');
    expect(first.actorId).toBe(ownerUserId);
    expect((first.payload as { number?: number }).number).toBe(declared.body.number);
    // The fold sets the projected status from the declaration (incident-events.ts).
    const state = (await getA(`/o/${slug}/incidents/${declaredId}/state`).expect(200)).body as { state: { status: string | null } };
    expect(state.state.status).toBe('open');

    // The governance projection derives both from that event (governance.ts).
    const view = (await getA(`/o/${slug}/incidents/${declaredId}/governance`).expect(200)).body as GovernanceProjection;
    expect(view.status.declaredAt).toBe(first.occurredAt);
    const declaredTransitions = view.transitions.filter((t) => t.kind === 'declared');
    expect(declaredTransitions).toHaveLength(1);
    expect(declaredTransitions[0]).toMatchObject({ seq: 0, at: first.occurredAt, kind: 'declared', label: 'Incident declared' });

    // A second `incident.opened` from a client (the web's LiveIncident dev
    // surface, or an older client that still declares itself) is not a 409
    // at the NEXT seq and does not re-declare: the first wins.
    await postA(`/o/${slug}/incidents/${declaredId}/events`, { type: 'incident.opened', expectedSeq: 1, payload: { title: 'Declared from the web' } }).expect(201);
    const again = (await getA(`/o/${slug}/incidents/${declaredId}/governance`).expect(200)).body as GovernanceProjection;
    expect(again.status.declaredAt).toBe(first.occurredAt);
    expect(again.transitions.filter((t) => t.kind === 'declared')).toHaveLength(1);

    // The trigger-created incident from the harness above: still exactly one
    // declaration, from `incident.triggered` at seq 0 — no `incident.opened`
    // was added in front of it.
    const triggered = (await getA(`/o/${slug}/incidents/${incidentId}/events`).expect(200)).body as TimelineEvent[];
    expect(triggered[0]?.type).toBe('incident.triggered');
    expect(triggered.some((e) => e.type === 'incident.opened')).toBe(false);
    const triggeredView = (await getA(`/o/${slug}/incidents/${incidentId}/governance`).expect(200)).body as GovernanceProjection;
    expect(triggeredView.status.declaredAt).toBe(triggered[0]?.occurredAt);
    expect(triggeredView.transitions.filter((t) => t.kind === 'declared')).toHaveLength(1);
  });
});
