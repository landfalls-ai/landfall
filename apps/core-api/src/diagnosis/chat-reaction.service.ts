// chat-reaction.service.ts — the system agent as a continuous chat participant
// (feature 026). Subscribes to the incident event stream (already published to
// NATS by the outbox relay), and on a HUMAN chat question/@-mention in an OPEN
// incident, posts a grounded `agent.message` reply and refreshes the w-status
// widget. Loop-safe (reacts only to human chat.message), at-most-once per
// message (event-sourced `agent.reaction {sourceSeq}` marker), rate-limited.
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { IncidentsService } from '../incidents/incidents.service';
import { shouldReact } from './reaction-policy';

const AGENT_ACTOR = 'diagnosis-agent';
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
        await this.react(slug, incidentId, String((event.payload as Record<string, unknown>)?.text ?? ''), event.seq);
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
        (e) => e.type === 'agent.reaction' && (e.payload as Record<string, unknown> | null)?.['sourceSeq'] === sourceSeq,
      );
      if (already) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: 'agent.reaction', expectedSeq, payload: { sourceSeq, humanActorId, at: new Date().toISOString() } },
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
  private async react(slug: string, incidentId: string, question: string, inReplyToSeq: number): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const p = (e: { payload?: unknown }) => (e.payload ?? {}) as Record<string, unknown>;
    const findings = tl.filter((e) => e.type === 'agent.finding' || e.type === 'edge.finding');
    const hyp = [...tl].reverse().find((e) => e.type === 'agent.hypothesis.raised');
    const prop = [...tl].reverse().find((e) => e.type === 'agent.remediation.proposed' || e.type === 'edge.action.proposed');

    const hypothesis = hyp ? String(p(hyp).statement ?? '') : '';
    const confidence = hyp && typeof p(hyp).confidence === 'number' ? ` (${Math.round(Number(p(hyp).confidence) * 100)}%)` : '';
    const proposal = prop ? String(p(prop).description ?? '') : '';
    const provenance = [
      ...new Set(findings.map((f) => String(p(f).resource ?? '')).filter(Boolean)),
    ];

    const q = question.trim().replace(/\s+/g, ' ').slice(0, 120);
    const parts = [
      `Re: "${q}" —`,
      hypothesis ? `current hypothesis${confidence}: ${hypothesis}` : 'still gathering signal — no confirmed hypothesis yet',
      `${findings.length} finding(s) so far.`,
      proposal ? `Proposed fix (needs approval): ${proposal}` : '',
      'Ask me to dig into a specific signal, e.g. "@agent check the ALB now".',
    ].filter(Boolean);

    await this.appendOcc(slug, incidentId, 'agent.message', {
      text: parts.join(' '),
      provenance: provenance.length ? provenance : ['incident timeline'],
      inReplyToSeq,
      at: new Date().toISOString(),
    });

    await this.upsertStatus(slug, incidentId, {
      phase: prop ? 'awaiting approval' : hypothesis ? 'hypothesis formed' : 'investigating',
      findings: findings.length,
      hypothesis,
      proposal,
    });
  }

  /** Upsert the single w-status widget to the latest state (feature 024/026). */
  private async upsertStatus(
    slug: string,
    incidentId: string,
    s: { phase: string; findings: number; hypothesis: string; proposal: string },
  ): Promise<void> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const hasWidget = tl.some(
      (e) => e.type === 'agent.widget.requested' && (e.payload as Record<string, unknown> | null)?.['widgetId'] === 'w-status',
    );
    if (!hasWidget) {
      await this.appendOcc(slug, incidentId, 'agent.widget.requested', { widgetId: 'w-status', widgetType: 'logView', title: 'Investigation status' });
    }
    const lines = [
      { message: `Phase: ${s.phase}` },
      { message: `Findings so far: ${s.findings}` },
      ...(s.hypothesis ? [{ message: `Current hypothesis: ${s.hypothesis}` }] : []),
      ...(s.proposal ? [{ message: `Proposed fix (needs approval): ${s.proposal}` }] : []),
      { message: `Updated ${new Date().toISOString().slice(11, 19)}Z` },
    ];
    await this.appendOcc(slug, incidentId, 'agent.widget.executed', { widgetId: 'w-status', type: 'logView', status: 'rendered', data: { lines } });
  }

  // ---- helpers ----

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await this.prisma.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }).catch(() => null);
    return org?.slug ?? null;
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
