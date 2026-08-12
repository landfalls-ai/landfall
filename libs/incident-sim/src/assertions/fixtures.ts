// fixtures.ts — the canonical RED fixture every assertion spec builds from:
// incident #27's actual shape (019ff2ec-889e-7ca3-abb8-ea06f8234592), as
// established by the process audit and re-verified against the live raw
// timeline during specification. Condensed to exactly what each assertion
// reads — full event count in the real incident was 183 (mostly
// `edge.participant.heartbeat` noise, correctly omitted here).
import type { TimelineEvent } from '@landfall/contracts';
import type { AuditLogEntry, Incident, IncidentMetrics } from '@landfall/persistence';
import type { DbSnapshot, HarnessRun } from '../types';

export function ev(seq: number, type: string, payload: Record<string, unknown>, occurredAt = '2026-08-11T22:00:00.000Z'): TimelineEvent {
  return { seq, type, payload, occurredAt, actorType: 'system' };
}

export function baseDbSnapshot(overrides: Partial<DbSnapshot> = {}): DbSnapshot {
  return {
    incident: {
      id: '019ff2ec-889e-7ca3-abb8-ea06f8234592',
      tenantId: 'tenant-landfall',
      status: 'open',
    } as unknown as Incident,
    incidentMetrics: {
      incidentId: '019ff2ec-889e-7ca3-abb8-ea06f8234592',
      status: 'open',
      lastSeq: 53,
    } as unknown as IncidentMetrics,
    auditLog: [] as AuditLogEntry[],
    ...overrides,
  };
}

/**
 * Incident #27's real shape: a 50%-confidence, zero-finding hypothesis
 * (seq 20) approved (seq 50) as a production mitigation with ZERO claim.*
 * events anywhere, followed 14 minutes later by a corrected edge.finding
 * (seq 127) that is never reconciled, plus a failed upload_artifact attempt
 * with no artifact.shared event and no matching audit row (RLS/tenant scoping
 * means the fixture's audit log can legitimately be empty too — the point
 * A2 tests is the ABSENCE of a durable record, which an empty log already is).
 */
export function incident27RedRun(): HarnessRun {
  const events: TimelineEvent[] = [
    ev(1, 'incident.opened', { title: 'core-api error logs observed in CloudWatch and Coralogix', severity: 'sev3' }),
    ev(10, 'agent.run.started', { model: 'qwen' }),
    ev(12, 'agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/5xxErrorRate' }),
    ev(13, 'agent.query', { source: 'cloudwatch', operation: 'listMetrics', resource: 'origin/p99' }),
    ev(14, 'agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'alb/HealthyHostCount' }),
    ev(15, 'agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'cloudfront/errorlogs', failed: true, error: 'log group does not exist' }),
    ev(16, 'agent.query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'deploy/changes', failed: true, error: 'log group does not exist' }),
    ev(17, 'agent.query', { source: 'coralogix', operation: 'query', resource: 'coralogix/query', denied: true }),
    ev(
      20,
      'agent.hypothesis.raised',
      {
        statement: 'The incident may be due to an issue with the CloudFront service or the log group configuration.',
        confidence: 0.5,
        evidence: ['cloudfront/5xxErrorRate', 'origin/p99', 'alb/HealthyHostCount', 'cloudfront/errorlogs', 'deploy/changes', 'coralogix/query'],
      },
    ),
    ev(25, 'agent.widget.executed', {
      widgetId: 'w-status',
      type: 'logView',
      status: 'rendered',
      data: { lines: ['Phase: awaiting approval', 'Findings so far: 0'] },
    }),
    ev(26, 'agent.widget.executed', {
      widgetId: 'w-remediation',
      type: 'logView',
      status: 'rendered',
      data: { lines: ['Root-cause hypothesis (50%)'] },
    }),
    ev(27, 'remediation.proposed', {
      remediationId: 'rem-mit-019ff2ec',
      version: 'vbb913143',
      kind: 'action',
      track: 'production-mitigation',
      actionType: 'production-mitigation',
      rootCause: 'The incident may be due to an issue with the CloudFront service or the log group configuration.',
      stableFix: 'Durably address the root cause — add a pipeline guard/regression test so it cannot recur.',
      provenance: [{ quote: 'The incident may be due to an issue with the CloudFront service or the log group configuration.', sourceSeq: 20, sourceType: 'hypothesis' }],
      rootCauseConfidence: 0.5,
      insufficientEvidence: false,
      rootCauseUndetermined: false,
    }),
    ev(30, 'agent.run.concluded', { ok: true }),
    ev(50, 'remediation.approved', { remediationId: 'rem-mit-019ff2ec', version: 'vbb913143', approvedBy: '019fb74a-99e5-7c32-8ef5-3151b77c87c4' }),
    ev(52, 'remediation.executing', { remediationId: 'rem-mit-019ff2ec', version: 'vbb913143', adapterId: 'simulation', executor: '019fb74a-99e5-7c32-8ef5-3151b77c87c4' }),
    ev(53, 'remediation.executed', { remediationId: 'rem-mit-019ff2ec', version: 'vbb913143', adapterId: 'simulation', simulated: true, output: '[simulated] would execute (no real change made)' }),
    // The real seq-70 chat reply ("what are you currently doing?"), post T004:
    // a fixed-slot template with no model call, now correctly stamped
    // synthesized:false — but with no disclosure marker yet (that's Phase 5's
    // job, T034/T050a), so A7 correctly fails against this today.
    ev(70, 'agent.message', {
      text: 'Re: "what are you currently doing?" — current hypothesis (50%): ... 0 finding(s) so far.',
      synthesized: false,
    }, '2026-08-11T22:32:37.375Z'),
    ev(127, 'edge.finding', {
      kind: 'member',
      text: 'Actual root cause (verified live against AWS) differs from the diagnosis-agent\'s approved hypothesis: a PrismaClientUnknownRequestError burst in CliHandoffGrantService.redeem.',
    }, '2026-08-11T22:43:45.772Z'),
  ];

  const toolCallLog: HarnessRun['toolCallLog'] = [
    { tool: 'get_brief', args: {}, result: { text: 'incident brief' }, atMs: 1000 },
    { tool: 'post_finding', args: { text: 'root cause finding' }, result: { text: 'posted' }, atMs: 2000 },
    { tool: 'post_widget', args: { widgetId: 'w-evidence' }, result: { text: 'posted' }, atMs: 3000 },
    { tool: 'propose_action', args: { description: 'verify deploy' }, result: { text: 'proposed' }, atMs: 4000 },
    { tool: 'upload_artifact', args: { filename: 'summary.md' }, result: { error: 'AccessDenied: not authorized to perform s3:CreateBucket' }, atMs: 5000 },
  ];

  return { events, toolCallLog, dbSnapshot: baseDbSnapshot() };
}
