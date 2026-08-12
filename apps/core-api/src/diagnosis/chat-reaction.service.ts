// chat-reaction.service.ts — the system agent as a continuous chat participant
// (feature 026). Subscribes to the incident event stream (already published to
// NATS by the outbox relay), and on a HUMAN chat question/@-mention in an OPEN
// incident, posts a grounded `agent.message` reply and refreshes the w-status
// widget. Loop-safe (reacts only to human chat.message), at-most-once per
// message (event-sourced `agent.reaction {sourceSeq}` marker), rate-limited.
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { IncidentsService } from '../incidents/incidents.service';
import { SignalsService } from '../signals/signals.service';
import { shouldReact } from './reaction-policy';
import { buildLiveDataPorts } from './live-data';
import {
  AGENT_MESSAGE_EVENT,
  AGENT_REACTION_EVENT,
  resourceForQuestion,
} from './reaction-events';
import { STATUS_WIDGET_ID, STATUS_WIDGET_TITLE, STATUS_WIDGET_TYPE, statusWidgetLines, statusWidgetSourceSeqs, type InvestigationStatus } from './status-widget';
import { planRemediationRefresh } from './remediation-widget';
import { projectClaims, stagedEvent, type VettingEvent } from '@landfall/vetting';
import { admittedOnly, excludeQuarantined, shadowExclusions, type SeqRow, type ViewerRef } from '../vetting/context-filter';
import { logShadowExclusions } from '../vetting/shadow-report';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryReadService } from '../org-memory/org-memory-read.service';
import { toIncidentDisplayIds } from '../org-memory/display-ids';

const AGENT_ACTOR = 'diagnosis-agent';

/** Feature 054, FR-008/FR-009: a failed/slow org-memory lookup degrades to
 * "nothing on record" here too — same contract as the diagnosis agent's port. */
async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]).catch(() => fallback);
}

/** A loose "has this happened before"-style question (FR-009) — deliberately
 * generous rather than a narrow keyword match, since a missed match just means
 * a normal reply with no memory reference, never a wrong answer. */
const HISTORY_QUESTION_RE = /\b(happened|seen|occurred?)\b.*\b(before|previously|again|prior)\b|\bhistory\b/i;

/** Defensive summary of a raw read-only signals result (metric or logs). */
function summarizeSignal(resource: string, raw: unknown): string {
  const r = (raw && typeof raw === 'object' ? ((raw as Record<string, unknown>).raw ?? raw) : raw) as Record<string, unknown> | undefined;
  const dps = (r?.['Datapoints'] ?? r?.['datapoints']) as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(dps) && dps.length) {
    const last = dps[dps.length - 1];
    const v = last?.['Average'] ?? last?.['Maximum'] ?? last?.['value'];
    return `${resource} latest ≈ ${typeof v === 'number' ? Math.round(v * 100) / 100 : String(v)}`;
  }
  const events = (r?.['events'] ?? r?.['logEvents']) as unknown[] | undefined;
  if (Array.isArray(events)) return `${resource}: ${events.length} recent log event(s)`;
  if (r?.['error']) return `${resource}: ${String(r['error'])}`;
  return `${resource}: data retrieved`;
}
/** Wildcard subject for every tenant's incident events (streamKey `incident:{id}`). */
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

@Injectable()
export class ChatReactionService implements OnModuleInit {
  private readonly logger = new Logger(ChatReactionService.name);
  /** Incidents with a reaction currently in flight (one at a time each). */
  private readonly inFlight = new Set<string>();
  /** incidentId → timestamps (ms) of recent reactions, for the per-minute cap. */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly bus: NatsEventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly signals: SignalsService,
    private readonly admission: AdmissionService,
    private readonly orgMemory: OrgMemoryReadService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.chatReaction.enabled) {
      this.logger.log('chat-reactive agent disabled (CHAT_REACTION_ENABLED=false)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`chat-reactive agent listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`chat-reaction subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  /** Handle one incident event; best-effort (throwing would nack + redeliver). */
  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'chat.message' || event.actorType !== 'human') return; // fast loop guard
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      const status = await this.incidentStatus(slug, incidentId);
      if (!shouldReact(event, status, this.config.chatReaction.mention)) return;
      if (!this.rateOk(incidentId) || this.inFlight.has(incidentId)) return;

      this.inFlight.add(incidentId);
      try {
        // at-most-once: claim this source message via an event-sourced marker.
        const claimed = await this.claim(slug, incidentId, event.seq, String((event.payload as Record<string, unknown>)?.humanActorId ?? ''));
        if (!claimed) return; // another replica/delivery already handled it
        this.markReacted(incidentId);
        try {
          await this.react(slug, incidentId, String((event.payload as Record<string, unknown>)?.text ?? ''), event.seq, event.tenantId);
        } catch (err) {
          // #1303: once the message is claimed, silence must not be the failure
          // mode — the human asked the room a question and is watching for an
          // answer. Post an honest miss (an agent.message can never re-trigger
          // a reaction, so this cannot loop) and keep the error visible in logs.
          this.logger.warn(`chat reaction failed for ${incidentId}: ${(err as Error).message}`);
          await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
            text: 'I hit an error answering that — try asking again in a moment.',
            provenance: ['incident timeline'],
            inReplyToSeq: event.seq,
            at: new Date().toISOString(),
            // Feature 20260812-010632 (US1/US3, T004): a canned miss, not a
            // model-generated answer — additive field, data-model.md §9.
            synthesized: false,
            // T034/FR-014: the disclosure marker libs/incident-sim's A7
            // assertion requires — `synthesized:false` alone records the
            // FACT for downstream consumers (canvas, terminal digest) to
            // read; this additionally confirms THIS event's own disclosure
            // obligation is discharged at its origin, so a consumer can
            // trust the marker's presence rather than re-deriving it.
            disclosedAsTemplated: true,
          }).catch(() => undefined);
        }
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      this.logger.warn(`chat reaction error: ${(err as Error).message}`);
    }
  }

  /** Append the at-most-once marker; false if this sourceSeq was already claimed. */
  private async claim(slug: string, incidentId: string, sourceSeq: number, humanActorId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const already = tl.some(
        (e) => e.type === AGENT_REACTION_EVENT && (e.payload as Record<string, unknown> | null)?.['sourceSeq'] === sourceSeq,
      );
      if (already) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: AGENT_REACTION_EVENT, expectedSeq, payload: { sourceSeq, humanActorId, at: new Date().toISOString() } },
          AGENT_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue; // concurrent writer — re-read + retry (may find the marker)
        throw e;
      }
    }
    return false;
  }

  /**
   * Answer-from-state (feature 026 US1): summarize the incident's current
   * findings/hypothesis/proposal into a grounded reply, post it as `agent.message`,
   * and refresh the w-status widget. (Running read-only tools on demand — US2 — is
   * a follow-up; this reply never fabricates and always cites provenance.)
   */
  private async react(slug: string, incidentId: string, question: string, inReplyToSeq: number, tenantId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const p = (e: { payload?: unknown }) => (e.payload ?? {}) as Record<string, unknown>;
    // The SECOND agent-context assembly boundary — same composition, same order,
    // same viewer resolution as diagnosis.service.ts `ports.room.updates`:
    //
    //   feature 029 (SC-001) — drop QUARANTINED (voted-wrong) context first, so
    //     admission can never weaken it;
    //   feature 034 (SC-001) — then drop every claim that has not earned
    //     ADMISSION. The chat reactor is the SHARED agent: it has no owning
    //     human, so it sees NOBODY's staged claims.
    //
    // Applied BEFORE gathering findings/hypothesis/proposal, so nothing excluded
    // can be ingested or cited. Hide-not-delete; whatever passes is still
    // untrusted data (FR-007/SC-004, FR-017/SC-006).
    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean });
    const viewer: ViewerRef = { agentInstanceId: AGENT_ACTOR, kind: 'agent' };
    const filterOpts = {
      ...('policy' in gate ? { policy: gate.policy } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    };
    const quarantineFiltered = excludeQuarantined(tl as unknown as SeqRow[]);
    const visible = admittedOnly(quarantineFiltered, viewer, filterOpts);
    // #253 — shadow mode REPORTS what an enforcing gate would have taken out of
    // this exact turn's context, and takes nothing out. `gate.mode` is 'shadow'
    // only when the tenant asked for it; every other mode makes this a no-op.
    logShadowExclusions(this.logger, { slug, incidentId, boundary: 'chat-reaction', viewerKind: 'agent' }, shadowExclusions(quarantineFiltered, viewer, { ...filterOpts, shadow: 'mode' in gate && gate.mode === 'shadow' }));
    const findings = visible.filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding');
    const hyp = [...visible].reverse().find((e) => e.type === 'agent.hypothesis.raised');
    const prop = [...visible].reverse().find((e) => e.type === 'agent.remediation.proposed' || e.type === 'edge.action.proposed');

    const hypothesis = hyp ? String(p(hyp).statement ?? '') : '';
    const confidence = hyp && typeof p(hyp).confidence === 'number' ? ` (${Math.round(Number(p(hyp).confidence) * 100)}%)` : '';
    const proposal = prop ? String(p(prop).description ?? '') : '';
    const provenance = [
      ...new Set(findings.map((f) => String(p(f).resource ?? '')).filter(Boolean)),
    ];

    // US2 (feature 026): when the question asks to CHECK current state, run the
    // ONE read-only signals read the resource maps to (fixed by the map, not the
    // model), report it as a finding + inline. Graceful degrade → answer from state.
    let freshLine = '';
    const resource = resourceForQuestion(question);
    if (resource) {
      try {
        const tenant = await this.signals.resolveTenant(slug, AGENT_ACTOR);
        const raw = await buildLiveDataPorts(this.signals, tenant, incidentId).query(null, { resource });
        const summary = summarizeSignal(resource, raw);
        freshLine = `Live check — ${summary}.`;
        // #1103: a failed read (RawResult.partial+.error, or the port's bare
        // `{ error }` refusal) still gets reported to the human — but flagged,
        // so remediation-widget.ts's findingSignals() can never treat "the
        // query didn't work" as evidence for an actionable remediation.
        const toolError = Boolean(raw && typeof raw === 'object' && (raw as Record<string, unknown>).error);
        await this.appendOcc(slug, incidentId, 'agent.finding', {
          text: `Live read of ${resource}: ${summary}`,
          resource,
          provenance: { source: 'cloudwatch', resource },
          ...(toolError ? { toolError: true } : {}),
        });
        if (!provenance.includes(resource)) provenance.push(resource);
      } catch (err) {
        this.logger.warn(`live read of ${resource} failed (answering from state): ${(err as Error).message}`);
      }
    }

    // Feature 054 (Story 3, FR-009): "has this happened before?" grounded in
    // this organization's own memory — a cited answer, or an honest "nothing
    // on record", never a fabricated one. Best-effort, same as ports.orgMemory
    // (FR-008's contract): a failure here degrades to "nothing on record"
    // exactly like a genuine empty result, never a blocking error.
    let orgHistoryLine = '';
    if (HISTORY_QUESTION_RE.test(question)) {
      const relevant = await withTimeout(this.orgMemory.findRelevant(tenantId, question), 1500, []);
      if (relevant.length) {
        // PR #464 review finding: raw incident UUIDs must never render into
        // human-facing chat text (feature 031/024) — `formatIncidentDisplayId`
        // via this shared helper, same as incident-reader.ts.
        const rawIds = [...new Set(relevant.flatMap((e) => e.sourceIncidentIds))];
        const orgName = await this.orgNameForTenant(tenantId);
        const displayIds = await toIncidentDisplayIds(this.prisma, tenantId, orgName, rawIds).catch(() => rawIds);
        orgHistoryLine = `We've seen this before: ${relevant.map((e) => e.title).join('; ')} (see ${displayIds.join(', ')}).`;
      } else {
        orgHistoryLine = 'Nothing like this is on record for this organization yet.';
      }
    }

    const q = question.trim().replace(/\s+/g, ' ').slice(0, 120);
    const parts = [
      `Re: "${q}" —`,
      freshLine,
      orgHistoryLine,
      hypothesis ? `current hypothesis${confidence}: ${hypothesis}` : 'still gathering signal — no confirmed hypothesis yet',
      `${findings.length} finding(s) so far.`,
      proposal ? `Proposed fix (needs approval): ${proposal}` : '',
      'Ask me to dig into a specific signal, e.g. "@agent check the ALB now".',
    ].filter(Boolean);

    await this.appendOcc(slug, incidentId, AGENT_MESSAGE_EVENT, {
      text: parts.join(' '),
      provenance: provenance.length ? provenance : ['incident timeline'],
      inReplyToSeq,
      at: new Date().toISOString(),
      // Feature 20260812-010632 (US1/US3, T004): `parts` above is a fixed-slot
      // string template with NO model call — additive field, data-model.md §9.
      // (Both AGENT_MESSAGE_EVENT call sites in this file are template-based;
      // the task's "one call site" framing undercounted the honest-miss path
      // above, which is equally non-synthesized and now flagged the same way.)
      synthesized: false,
      // T034/FR-014: see the other call site's identical comment.
      disclosedAsTemplated: true,
    });

    await this.upsertStatus(slug, incidentId, {
      phase: prop ? 'awaiting approval' : hypothesis ? 'hypothesis formed' : 'investigating',
      findings: (await this.incidents.getTimeline(slug, incidentId)).filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding').length,
      hypothesis,
      // #1033: same widget, same quarantine-awareness as the initial run.
      hypothesisSeq: hyp?.seq,
      proposal,
    });

    // feature 027: the investigation advanced (this human turn may have added a
    // finding/hypothesis), so recompute both remediation tracks and re-upsert the
    // w-remediation widget. A track is superseded only when its content changed
    // (event-sourced, preserves history). This path runs ONLY for a human question
    // in an OPEN incident (shouldReact gate), so tracks freeze once it's closed.
    await this.refreshRemediation(slug, incidentId);
  }

  /**
   * feature 027: (re)emit both remediation tracks + refresh the w-remediation
   * widget from the current timeline. Propose-only; the reused feature-007 path
   * gates any execution behind explicit human approval.
   */
  private async refreshRemediation(slug: string, incidentId: string): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const plan = planRemediationRefresh(tl, incidentId);

    // Feature 20260812-010632 (US2, T023): the SAME structural claim-staging
    // this feature adds to diagnosis.service.ts's own refreshRemediation() —
    // duplicated here rather than shared, matching this pair of files'
    // existing convention of each keeping its own copy of this method. A
    // chat-triggered remediation refresh must not be a second call site the
    // gate's evidence requirement can be forgotten at (research.md D5).
    for (const p of plan.proposals) {
      if (p.payload['track'] !== 'production-mitigation' || p.payload['kind'] !== 'action') continue;
      const provenance = (p.payload['provenance'] as Array<{ sourceType?: string; sourceSeq?: number; quote?: string }> | undefined) ?? [];
      const hypRef = provenance.find((r) => r.sourceType === 'hypothesis' && typeof r.sourceSeq === 'number');
      if (!hypRef?.sourceSeq) continue;
      const claimSeq = await this.stageClaimForHypothesis(slug, incidentId, hypRef.sourceSeq, hypRef.quote ?? '');
      p.payload['provenance'] = [{ sourceType: 'hypothesis', sourceSeq: claimSeq, quote: hypRef.quote ?? '' }];
    }

    for (const ev of plan.proposals) await this.appendOcc(slug, incidentId, ev.type, ev.payload);
    if (plan.widgetRequested) await this.appendOcc(slug, incidentId, plan.widgetRequested.type, plan.widgetRequested.payload);
    await this.appendOcc(slug, incidentId, plan.widgetExecuted.type, plan.widgetExecuted.payload);
  }

  /** See diagnosis.service.ts's identical method for the full rationale (why
   * this bypasses AdmissionService.stage()'s edge-grant verification). */
  private async stageClaimForHypothesis(slug: string, incidentId: string, hypothesisSeq: number, quote: string): Promise<number> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const events = tl as unknown as VettingEvent[];
    const existing = projectClaims(events, { gateEnabled: true }).claims.find((c) =>
      c.provenance.some((r) => r.sourceType === 'hypothesis' && r.sourceSeq === hypothesisSeq),
    );
    if (existing) return existing.seq;

    const ev = stagedEvent(
      {
        claimClass: 'causal',
        statement: `Hypothesis (seq ${hypothesisSeq}): ${quote}`.trim(),
        provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote }],
        actor: { humanActorId: '', agentInstanceId: AGENT_ACTOR, displayName: 'Diagnosis Agent', kind: 'agent' },
      },
      new Date().toISOString(),
    );
    // appendOcc() (unlike diagnosis.service.ts's append()) returns void, not
    // the landed seq — retry the same OCC loop locally so the caller gets the
    // claim's actual seq to redirect the proposal's provenance at.
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl2 = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl2.length ? Math.max(...tl2.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, AGENT_ACTOR);
        return expectedSeq;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException(`could not stage claim for hypothesis seq ${hypothesisSeq} after retries`);
  }

  /** Upsert the single w-status widget to the latest state (feature 024/026). */
  private async upsertStatus(
    slug: string,
    incidentId: string,
    s: InvestigationStatus,
  ): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const hasWidget = tl.some(
      (e) => e.type === 'agent.widget.requested' && (e.payload as Record<string, unknown> | null)?.['widgetId'] === STATUS_WIDGET_ID,
    );
    if (!hasWidget) {
      await this.appendOcc(slug, incidentId, 'agent.widget.requested', { widgetId: STATUS_WIDGET_ID, widgetType: STATUS_WIDGET_TYPE, title: STATUS_WIDGET_TITLE });
    }
    await this.appendOcc(slug, incidentId, 'agent.widget.executed', { widgetId: STATUS_WIDGET_ID, type: STATUS_WIDGET_TYPE, status: 'rendered', data: { lines: statusWidgetLines(s) }, sourceSeqs: statusWidgetSourceSeqs(s) });
  }

  // ---- helpers ----

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303: this was a bare read that matched ZERO rows under FORCE RLS on
    // dev, so every reaction died silently at `if (!slug) return`.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }

  /** Feature 054: org name for `formatIncidentDisplayId` — falls back to an
   * empty string (which that function itself renders as "Incident N"). */
  private async orgNameForTenant(tenantId: string): Promise<string> {
    const org = await orgByTenantId(this.prisma, tenantId, { name: true });
    return org?.name ?? '';
  }

  private async incidentStatus(slug: string, incidentId: string): Promise<string | null> {
    try {
      const res = (await this.incidents.getState(slug, incidentId)) as { state?: { status?: string | null } };
      return res?.state?.status ?? 'open';
    } catch {
      return null; // unknown incident → don't react
    }
  }

  private rateOk(incidentId: string): boolean {
    const now = Date.now();
    const win = (this.recent.get(incidentId) ?? []).filter((t) => now - t < 60_000);
    this.recent.set(incidentId, win);
    return win.length < this.config.chatReaction.maxPerMin;
  }
  private markReacted(incidentId: string): void {
    const win = this.recent.get(incidentId) ?? [];
    win.push(Date.now());
    this.recent.set(incidentId, win);
  }

  /** Append with optimistic-concurrency retry (system actor = the agent). */
  private async appendOcc(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, AGENT_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
  }
}
