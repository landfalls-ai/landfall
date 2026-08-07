// org-memory-extraction.service.ts — US1: on incident close, extract
// already-corroborated facts into the organization's memory (feature 054).
//
// Event-reactive (R3), not a periodic sweep: subscribes to the same
// `landfall.events.*.incident.*` wildcard `ChatReactionService` already uses,
// and reacts to a `status.changed` transition into a resolved-like status
// (R2 — there is no separate "postmortem finalized" signal in this codebase).
// At-most-once via a `memory.extraction.completed` marker appended to the
// SOURCE INCIDENT's own timeline (R3), mirroring `ChatReactionService.claim()`
// exactly rather than a new tracking table.
//
// Admission reuses the platform's existing chokepoint verbatim (R1): the same
// `projectVetting`/`projectClaims`/`classifyClaims` composition
// `incident-reader.ts`'s `managerBrief()` already uses to build `ClaimLike[]`
// and `ConfidenceInputs` — no second, competing admission judgment.
import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { NatsEventBus, type DomainEvent } from '@landfall/events';
import { classifyClaims, type ClaimLike, type ConfidenceInputs } from '@landfall/mcp-gateway';
import { projectClaims, projectVetting, type VettingEvent } from '@landfall/vetting';
import { computeTags, buildMemoryWrites, type CandidateMemoryFact } from '@landfall/org-memory';
import { IncidentsService } from '../incidents/incidents.service';
import { PrismaService } from '@landfall/persistence';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryRepository } from './org-memory.repository';

const AGENT_ACTOR = 'system:extraction';
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const EXTRACTION_MARKER_EVENT = 'memory.extraction.completed';
/** Same vocabulary org-metrics already uses for "is this status resolved-like?" (R2). */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);

function payloadOf(e: { payload?: unknown }): Record<string, unknown> {
  return (e.payload ?? {}) as Record<string, unknown>;
}

/** Mirrors `incident-reader.ts`'s own `toClaimLikes` mapping exactly (R1) — the
 * same transform from libs/vetting's internal claim shape to the public
 * `ClaimLike` the classifier consumes. */
function toClaimLikes(
  claims: Array<{
    seq: number;
    statement: string;
    class: string;
    author?: { kind?: string };
    outcome?: { shortfall?: { text?: string } };
  }>,
): ClaimLike[] {
  const classes = ['observation', 'correlation', 'causal', 'directive'] as const;
  return claims.map((c) => ({
    seq: c.seq,
    statement: c.statement,
    claimClass: (classes as readonly string[]).includes(c.class) ? (c.class as ClaimLike['claimClass']) : 'causal',
    humanInChain: c.author?.kind !== 'agent',
    ...(c.outcome?.shortfall?.text ? { shortfallText: c.outcome.shortfall.text } : {}),
  }));
}

function verifiedSeqsOf(events: Array<{ type?: string; payload?: unknown }>): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.type !== 'claim.verified') continue;
    const p = payloadOf(e);
    if (p['outcome'] === 'succeeded' && Number.isFinite(Number(p['claimSeq']))) out.add(Number(p['claimSeq']));
  }
  return out;
}

@Injectable()
export class OrgMemoryExtractionService implements OnModuleInit {
  private readonly logger = new Logger(OrgMemoryExtractionService.name);
  /** Incidents currently being extracted (one at a time each — defends
   * against a duplicate delivery landing while the first is still in flight,
   * on top of the durable marker check). */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly bus: NatsEventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly admission: AdmissionService,
    private readonly repo: OrgMemoryRepository,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`org-memory extraction listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`org-memory extraction subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== 'status.changed') return;
      const status = String((event.payload as Record<string, unknown> | null)?.['status'] ?? '');
      if (!RESOLVED_STATUSES.has(status.toLowerCase())) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      if (this.inFlight.has(incidentId)) return;
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      this.inFlight.add(incidentId);
      try {
        const claimed = await this.claim(slug, incidentId);
        if (!claimed) return; // another replica/delivery already extracted this incident
        await this.extract(slug, incidentId, event.tenantId);
      } finally {
        this.inFlight.delete(incidentId);
      }
    } catch (err) {
      this.logger.warn(`org-memory extraction error: ${(err as Error).message}`);
    }
  }

  /** At-most-once claim (R3) — appended to the SOURCE INCIDENT's own
   * timeline, exactly like `ChatReactionService.claim()`. False if this
   * incident was already extracted (by this replica or another). */
  private async claim(slug: string, incidentId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const already = tl.some((e) => e.type === EXTRACTION_MARKER_EVENT);
      if (already) return false;
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(
          slug,
          incidentId,
          { type: EXTRACTION_MARKER_EVENT, expectedSeq, payload: { at: new Date().toISOString() } },
          AGENT_ACTOR,
        );
        return true;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    return false;
  }

  private async extract(slug: string, incidentId: string, tenantId: string): Promise<void> {
    const events = await this.incidents.getTimeline(slug, incidentId);

    const vetting = projectVetting(events as unknown as VettingEvent[]);
    const quarantinedSeqs = new Set(vetting.quarantinedSeqs);

    const gate = await this.admission.effectiveGate(slug).catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean; policy?: unknown; gateEnabledAt?: string });
    const claimsProjection = projectClaims(events as unknown as VettingEvent[], {
      ...('policy' in gate && gate.policy ? { policy: gate.policy as never } : {}),
      gateEnabled: gate.gateEnabled,
      ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    });
    const admittedSeqs = new Set(claimsProjection.admittedSeqs);
    const verifiedSeqs = verifiedSeqsOf(events);

    const claims = toClaimLikes(claimsProjection.claims as never);
    if (claims.length === 0) return; // nothing was ever staged for this incident — nothing to remember (edge case)

    const inputs: ConfidenceInputs = { gateEnabled: gate.gateEnabled, admittedSeqs, quarantinedSeqs, verifiedSeqs };
    const classified = classifyClaims(claims, inputs); // quarantined claims are already dropped (return null) inside this call — FR-003

    const candidates: CandidateMemoryFact[] = classified.map((c) => {
      // V1 subject-identification heuristic (spec.md Assumptions): tag-derived
      // grouping key from the claim's own statement text. A smarter version
      // (e.g. resolving the claim's provenance back to an `agent.finding`'s
      // structured `resource` field) is a natural follow-up, not required for
      // this feature's admission/isolation guarantees.
      const tags = computeTags(c.statement);
      const subjectKey = tags.slice(0, 3).join('-') || `incident-${incidentId}`;
      return {
        subjectType: 'other',
        subjectKey,
        tags,
        title: c.statement.length > 80 ? `${c.statement.slice(0, 79)}…` : c.statement,
        summary: c.statement,
        confidence: c.confidence,
        sourceIncidentId: incidentId,
        sourceClaimRef: { incidentId, seq: c.seq },
      };
    });

    const existing = await this.repo.listExistingForExtraction(tenantId);
    const writes = buildMemoryWrites(candidates, existing);
    for (const write of writes) await this.repo.applyWrite(tenantId, write, AGENT_ACTOR);
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    const org = await this.prisma.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }).catch(() => null);
    return org?.slug ?? null;
  }
}
