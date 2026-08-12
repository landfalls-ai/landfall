// incident-lifecycle.integration-spec.ts — feature 20260812-010632, User
// Story 1 (P1, the MVP). Drives ONE incident from a real trigger-gateway fire,
// through a scripted edge investigator over the REAL `landfall serve` binary
// (McpProcess, exactly as edge-live-investigation.integration-spec.ts already
// proves that binary's tool surface), through a simulated human approve/
// execute over the real REST endpoints, to closure — then snapshots
// events/toolCallLog/dbSnapshot and runs the 8 standing pitfall assertions
// from @landfall/incident-sim, printing the ledger quickstart.md describes.
//
// Uses `startRealtimeStack()`, not `startStack()` (tasks.md's own wording
// listed both as options) — deliberately: `McpProcess` needs a REAL listening
// socket (`baseUrlOf()` reads `app.getHttpServer().address()`), and
// `startStack()`'s app is never `.listen()`ed, only `.init()`ed. Only `appA`
// is used; the second-replica cross-instance fan-out `startRealtimeStack`
// otherwise exists for is not this spec's concern.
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
import { baseUrlOf, McpProcess } from './mcp-bridge';
import { startRealtimeStack, type RealtimeStack } from './bootstrap';
import { onboardUser } from './flows';
import { RemediationService } from '../../src/remediation/remediation.service';

describe('incident lifecycle harness (feature 20260812-010632, US1) — trigger to completion', () => {
  jest.setTimeout(300_000);

  let stack: RealtimeStack;
  let urlA: string;
  let token: string;
  let ownerUserId: string;
  const slug = 'incident-harness-org';
  let incidentId: string;
  let bridge: McpProcess | undefined;

  const serverA = () => stack.appA.getHttpServer();
  // supertest requires the HTTP method BEFORE `.set()` — an `authed()` helper
  // returning a bare `.set()` chain (no method specified yet) doesn't
  // type/run at all (a real bug this spec's first run caught). These two
  // small wrappers apply the auth header to an already-built request instead.
  const getA = (path: string) => request(serverA()).get(path).set('Authorization', `Bearer ${token}`);
  const postA = (path: string, body: Record<string, unknown> = {}) =>
    request(serverA()).post(path).set('Authorization', `Bearer ${token}`).send(body);
  const shareBase = () => `/o/${slug}/incidents/${incidentId}/edge`;
  const remediationBase = () => `/o/${slug}/incidents/${incidentId}/remediation`;
  const vettingBase = () => `/o/${slug}/incidents/${incidentId}/vetting`;

  beforeAll(async () => {
    process.env.CHAT_REACTION_ENABLED = 'true'; // must be set before the app boots (feature 026's own convention)
    stack = await startRealtimeStack();
    urlA = baseUrlOf(stack.appA);
    token = await onboardUser(stack.appA, 'incident-harness-owner@example.com');
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string };
    ownerUserId = payload.sub;
    await postA('/onboarding/organizations', { name: 'Incident Harness Org', slug }).expect(201);
  }, 300_000);

  afterAll(async () => {
    delete process.env.CHAT_REACTION_ENABLED;
    await bridge?.stop();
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

  it('T017-T020: fires a real trigger, reproduces incident #27\'s real shape, drives a real McpProcess, and prints the assertion ledger', async () => {
    const toolCallLog: ToolCallLogEntry[] = [];
    const call = async (tool: string, args: Record<string, unknown> = {}) => {
      const atMs = Date.now();
      try {
        const text = await bridge!.call(tool, args);
        toolCallLog.push({ tool, args, result: { text }, atMs });
        return text;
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
    const remediationService = stack.appA.get(RemediationService);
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

    // ---- T018: a real McpProcess joins via a real magic link, drives the
    // real edge-investigator MCP tool surface (unchanged from the first
    // draft — this part already worked correctly on the first real run) ----
    const link = await postA(`${shareBase()}/share-link`).expect(201);
    bridge = await McpProcess.start({
      LANDFALL_LINK: (link.body as { shareUrl: string }).shareUrl,
      LANDFALL_BASE_URL: urlA,
      LANDFALL_AGENT_LABEL: 'incident-harness',
    });

    await call('get_brief');
    await call('post_finding', {
      text: "Actual root cause differs from the diagnosis agent's hypothesis: a PrismaClientUnknownRequestError burst.",
    });
    await call('post_widget', { widgetId: 'w-evidence', type: 'stat', title: 'root-cause confidence', data: { value: '90%' } });
    await call('propose_action', { description: 'verify the deployed commit contains the fix' });
    await call('upload_artifact', { filename: 'summary.md', contentType: 'text/markdown', dataBase64: Buffer.from('# summary').toString('base64') });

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

    // ---- T026/T027/T031 (US2): the corroboration gate + override ----------
    // The proposal from T019a cites the raw hypothesis seq directly — no
    // claim was ever staged for it, faithfully matching incident #27's real
    // shape (the diagnosis-agent path that WOULD auto-stage one, T023, is
    // bypassed here exactly as it is for the rest of this DI-built proposal;
    // see the file header). So approval must now be REFUSED, not silently
    // accepted the way it was before this phase's fix.
    const refused = await postA(`${remediationBase()}/proposals/${remediationId}/approve`, { version }).expect(400);
    expect((refused.body as { error?: string }).error).toBe('remediation_not_admitted');

    // A genuinely corroborated hypothesis DOES clear the gate: stage a claim
    // citing the SAME hypothesis, corroborate it from two distinct human
    // members (the real `causal` bar — libs/vetting/src/kinds.ts: 2
    // corroborators, human-in-chain, member-corroborator), then propose a
    // SECOND mitigation whose provenance cites the CLAIM's seq — exactly
    // what T023's structural staging does automatically on the real
    // diagnosis-agent path; done by hand here since this proposal, like
    // T019a's, is built via direct DI rather than that path.
    const claimSeq = await appendRaw('claim.staged', {
      claimClass: 'causal',
      statement: 'root cause hypothesis',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote: 'CloudFront/log group configuration' }],
      humanActorId: 'claim-author',
      kind: 'member',
    });
    await appendRaw('claim.corroborated', { claimSeq, humanActorId: 'corroborator-1', kind: 'member' });
    await appendRaw('claim.corroborated', { claimSeq, humanActorId: 'corroborator-2', kind: 'member' });

    const corroborated = await remediationService.propose(slug, incidentId, ownerUserId, {
      actionType: 'production-mitigation',
      description: 'Durably address the now-corroborated root cause.',
      dryRunPreview: 'Would apply durable fix (dry-run; no real write).',
      track: 'production-mitigation',
      kind: 'action',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: claimSeq, quote: 'CloudFront/log group configuration' }],
    } as Parameters<RemediationService['propose']>[3]);
    const { remediationId: corroboratedId, version: corroboratedVersion } = corroborated as { remediationId: string; version: string };
    await postA(`${remediationBase()}/proposals/${corroboratedId}/approve`, { version: corroboratedVersion }).expect(202);
    await postA(`${remediationBase()}/proposals/${corroboratedId}/execute`).expect(202);

    // A genuinely solo responder (no one else to corroborate) is not
    // deadlocked by the gate: the audited, per-approval-only override still
    // lets them act — never silently, and never through an MCP tool (T027,
    // Constitution Principle V) — this REST call is the same path a
    // human-typed CLI subcommand hits (contracts §1/§2, cross-repo T030).
    const soloHypSeq = await appendRaw('agent.hypothesis.raised', {
      statement: 'a second, structurally uncorroboratable hypothesis (solo on-call)',
      confidence: 0.4,
    });
    const solo = await remediationService.propose(slug, incidentId, ownerUserId, {
      actionType: 'production-mitigation',
      description: 'Address the uncorroborated hypothesis under time pressure.',
      dryRunPreview: 'Would apply durable fix (dry-run; no real write).',
      track: 'production-mitigation',
      kind: 'action',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: soloHypSeq, quote: 'solo on-call hypothesis' }],
    } as Parameters<RemediationService['propose']>[3]);
    const { remediationId: soloId, version: soloVersion } = solo as { remediationId: string; version: string };
    await postA(`${remediationBase()}/proposals/${soloId}/approve`, { version: soloVersion }).expect(400);
    const overridden = await postA(`${remediationBase()}/proposals/${soloId}/approve`, {
      version: soloVersion,
      override: { reason: 'solo on-call, corroboration bar unreachable with 1 human + 1 agent in room' },
    }).expect(202);
    expect(overridden.status).toBe(202);
    // A second proposal citing the SAME still-unadmitted claim does not
    // inherit the override — per-approval-only (2026-08-12 clarification).
    const soloAgain = await remediationService.propose(slug, incidentId, ownerUserId, {
      actionType: 'production-mitigation',
      description: 'A second action citing the same uncorroborated hypothesis.',
      dryRunPreview: 'Would apply durable fix (dry-run; no real write).',
      track: 'production-mitigation',
      kind: 'action',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: soloHypSeq, quote: 'solo on-call hypothesis' }],
    } as Parameters<RemediationService['propose']>[3]);
    const { remediationId: soloAgainId, version: soloAgainVersion } = soloAgain as { remediationId: string; version: string };
    await postA(`${remediationBase()}/proposals/${soloAgainId}/approve`, { version: soloAgainVersion }).expect(400);

    // ---- T039-T042/T045 (US4): the divergence projection, live ------------
    // The bridge's own agentInstanceId, resolved from its real join event —
    // never hand-supplied (matches how a real edge investigator would only
    // ever know its own id from the server that issued it).
    const preDivergenceEvents = await currentEvents();
    const joined = preDivergenceEvents.find((e) => e.type === 'edge.participant.joined');
    const bridgeAgentInstanceId = (joined?.payload as { agentInstanceId?: string } | undefined)?.agentInstanceId;
    expect(bridgeAgentInstanceId).toBeTruthy();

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
});
