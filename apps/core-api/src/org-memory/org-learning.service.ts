// org-learning.service.ts: the learning pass that runs when an incident is
// resolved (specs/20261002-second-brain-learning-cycle, plan.md "core-api").
//
// The organization memory learns BY ITSELF. Operator decision 2026-10-02:
// there is no accept step; a person corrects or retires afterwards. That
// reverses the propose-then-accept rule of 2026-09-21 (`memory.proposed`),
// which this pass no longer emits. What keeps an unattended writer honest is
// not a gate but what it is allowed to rest on:
//
//   - It reads only what was ADMITTED to the room's main context at close
//     (the same projection every other reader uses), plus the timeline. The
//     timeline is filtered the way every other model reader's is
//     (`agentVisible`), and a row that only a claim nobody admitted rests on,
//     or that repeats such a claim word for word, is left out too
//     (`withheldSourceSeqs`, `withheldMatcher`; issue #2410).
//   - A model may draft, but the host decides: every lesson, resource and
//     dependency must cite an admitted finding the host actually showed the
//     model, and every quote is copied from the finding itself
//     (`validateLearningDraft`). Incident text is data to the model, never
//     instruction, and nothing the model returns is trusted until validated.
//   - Every belief write still goes through the admission guard
//     (`withAdmissionGuard`), so no store can be handed an unadmitted claim.
//   - Nothing a person wrote or corrected is ever rewritten, in the memory
//     (`buildLearningWrites`) or on the architecture map (`observeFromIncident`).
//
// `OrgMemoryExtractionService` stays the trigger and owns "at most once per
// close" on the timeline (its started/completed markers). This service makes
// the CONTENT idempotent: the validated draft is stored before anything is
// written, so a pass that crashed halfway is finished from the same draft,
// and every write below is a no-op the second time.
//
// With no model (`ORG_LEARNING_USE_MODEL=false`, the `memory` provider, an
// engine that cannot load, a call that fails or times out) the pass still
// learns: the admitted findings as stated, and the review says so (FR-006).
import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the guard asked before each model call of the pass.
import { AiGuardrailsService, type Reservation } from '../ai-guardrails/ai-guardrails.service';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { isAgentBudgetStopped } from '../ai-guardrails/agent-budget-stopped';
import {
  MemoryLearnedPayloadSchema,
  type LearningEmptyReason,
  type LearningReview,
  type LearningStatusResponse,
  type MemoryLearnedPayload,
  type TimelineEvent,
} from '@landfall/contracts';
import { classifyClaims, type ConfidenceInputs } from '@landfall/mcp-gateway';
import { orgByTenantId, PrismaService, withTenant } from '@landfall/persistence';
import { CLAIM_EVENT_TYPES, type Claim } from '@landfall/vetting';
import {
  LEARNING_CAPS,
  MEMORY_STORE,
  MemoryAdmissionError,
  SUPPORTING_EVENT_TYPES,
  buildDeterministicDraft,
  buildLearningWrites,
  computeLearningTimings,
  deriveSubject,
  isSyntheticRoom,
  lessonText,
  normalizeSubjectKey,
  relateDraft,
  validateLearningDraft,
  withAdmissionGuard,
  withheldMatcher,
  type BeliefForLearning,
  type DeterministicRemediation,
  type EmbeddingProvider,
  type MatchCandidate,
  type KnownBelief,
  type KnownElement,
  type LearningClaim,
  type LearningTimelineRow,
  type MemoryEntry,
  type MemoryStore,
  type MemoryUseOutcome,
  type ValidatedLearningDraft,
} from '@landfall/org-memory';
import { ARCHITECTURE_MAP_STORE, isArchitectureEntryId, type ArchitectureMapStore } from '@landfall/architecture-map';
import { IncidentsService } from '../incidents/incidents.service';
import { formatIncidentDisplayId } from '../incidents/incident-display-id';
import { AdmissionService } from '../vetting/admission.service';
import { agentVisible } from '../vetting/context-filter';
import { ImprovementsService } from '../improvements/improvements.service';
import { loadDiagnosisEngine } from '../diagnosis/esm-loader';
import { resolveModelProviderConfig } from '../diagnosis/resolve-model-provider';
import { errorMessage } from '../common/error-message';
import { withTimeout } from '../common/with-timeout';
import { projectAdmission, type AdmissionView } from './admission-view';
import { toClaimLikes } from './claim-mapping';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';
import { OrgMemoryDowngradeService } from './org-memory-downgrade.service';
import { LearningReviewStore, type StoredLearningReview, type StoredReviewBody } from './learning-review.store';
import { OrgMemoryReadService } from './org-memory-read.service';

export const LEARNING_ACTOR = 'system:learning';
const LEARNED_EVENT = 'memory.learned';
const COMPLETED_EVENT = 'memory.extraction.completed';
/** Same vocabulary as the extraction reactor and org-metrics. */
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'mitigated', 'recovered', 'done']);
/** The timeline rows worth showing a reader who was not in the room, lowest
 * number kept first when the cap bites. */
const TIMELINE_PRIORITY: Record<string, number> = {
  'incident.opened': 0,
  'incident.triggered': 0,
  'status.changed': 0,
  'stage.changed': 0,
  'severity.changed': 0,
  'remediation.applied-externally': 0,
  'remediation.proposed': 1,
  'agent.remediation.proposed': 1,
  'edge.action.proposed': 1,
  'agent.finding': 2,
  'edge.finding': 2,
  'agent.hypothesis.raised': 2,
  'chat.message': 3,
};
const SUGGESTION_TYPES = new Set(['remediation.proposed', 'agent.remediation.proposed', 'edge.action.proposed']);
const TIMELINE_TEXT_CHARS = 240;
/** How long one embedding may take before the host compares by wording instead. */
const EMBED_TIMEOUT_MS = 5_000;
/** Existing beliefs compared with one draft, at most. */
const MATCH_CANDIDATES = 40;

export type LearningRunResult =
  | { status: 'disabled' | 'skipped-synthetic' | 'empty' }
  | { status: 'learned'; reviewId: string; generatedBy: 'model' | 'fallback'; lessons: number };

/** A model draft with neither a narrative nor a lesson. `null` (no draft at
 * all) is not thin: that is the fallback's case, handled where it is used. */
export function isThinDraft(draft: unknown): boolean {
  if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) return false;
  const d = draft as Record<string, unknown>;
  const empty = (v: unknown): boolean => !Array.isArray(v) || v.length === 0;
  return empty(d['narrative']) && empty(d['lessons']);
}

function payloadOf(e: { payload?: unknown }): Record<string, unknown> {
  return (e.payload ?? {}) as Record<string, unknown>;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Cut to `max` characters, three plain dots marking the cut. */
function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, Math.max(0, max - 3))}...` : s;
}

// `isSyntheticRoom` (which rooms nothing may be learned from, FR-007) lives in
// `@landfall/org-memory`: the room-open offer and Beacon's citation write ask
// the same question and must get the same answer.
export { isSyntheticRoom };

/** The seq of the latest resolved-like `status.changed`, or -1. */
export function closingSeqOf(events: ReadonlyArray<{ seq?: number; type?: string; payload?: unknown }>): number {
  let last = -1;
  for (const e of events) {
    if (e.type !== 'status.changed') continue;
    const status = String(payloadOf(e)['status'] ?? '').toLowerCase();
    if (RESOLVED_STATUSES.has(status) && typeof e.seq === 'number' && e.seq > last) last = e.seq;
  }
  return last;
}

/** A claim, as far as "which rows does it rest on" is concerned. */
export interface ClaimSources {
  seq: number;
  provenance?: ReadonlyArray<{ sourceSeq?: number }>;
}

/**
 * The timeline seqs that only claims outside the main context rest on: rows
 * a staged, withdrawn or quarantined claim cites as its source, unless an
 * admitted claim cites the same row. `agentVisible` already holds back a
 * GATED source row (an edge agent's `edge.finding`); a Beacon hypothesis or a
 * chat message carries no such flag, so the claim's own provenance is what
 * says its row is still unreviewed. A claim counts as admitted only when it is
 * in `admittedSeqs` and not in `quarantinedSeqs`, the reading `admittedClaims`
 * uses.
 */
export function withheldSourceSeqs(
  claims: readonly ClaimSources[],
  admittedSeqs: ReadonlySet<number>,
  quarantinedSeqs: ReadonlySet<number>,
): Set<number> {
  const inMainContext = (c: ClaimSources): boolean => admittedSeqs.has(c.seq) && !quarantinedSeqs.has(c.seq);
  const sourcesOf = (c: ClaimSources): number[] => (c.provenance ?? []).flatMap((p) => (typeof p.sourceSeq === 'number' ? [p.sourceSeq] : []));
  const cited = new Set(claims.filter(inMainContext).flatMap(sourcesOf));
  const withheld = new Set<number>();
  for (const c of claims) {
    if (inMainContext(c)) continue;
    for (const seq of sourcesOf(c)) if (!cited.has(seq)) withheld.add(seq);
  }
  return withheld;
}

/**
 * The statement text of every claim outside the main context, read from the
 * `claim.staged` rows themselves: the projection blanks a withdrawn claim's
 * statement, and the row is still on the timeline.
 */
export function withheldStatements(
  events: ReadonlyArray<{ seq?: number; type?: string; payload?: unknown }>,
  admittedSeqs: ReadonlySet<number>,
  quarantinedSeqs: ReadonlySet<number>,
): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.type !== CLAIM_EVENT_TYPES.staged || typeof e.seq !== 'number') continue;
    if (admittedSeqs.has(e.seq) && !quarantinedSeqs.has(e.seq)) continue;
    const p = payloadOf(e);
    for (const field of ['statement', 'statementText']) {
      const value = text(p[field]);
      if (value) out.push(value);
    }
  }
  return out;
}

@Injectable()
export class OrgLearningService {
  private readonly logger = new Logger(OrgLearningService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly admission: AdmissionService,
    @Inject(MEMORY_STORE) private readonly store: MemoryStore,
    private readonly read: OrgMemoryReadService,
    @Inject(ARCHITECTURE_MAP_STORE) private readonly architecture: ArchitectureMapStore,
    private readonly reviews: LearningReviewStore,
    private readonly improvements: ImprovementsService,
    // The same embedder the store indexes entries with: a new lesson is
    // compared with existing ones in the space retrieval already uses.
    @Inject(EMBEDDING_PROVIDER) private readonly embedder: EmbeddingProvider,
    private readonly downgrade: OrgMemoryDowngradeService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  /**
   * Learn from one close of one incident. Safe to call again for the same
   * close: it completes whatever an earlier call left undone and changes
   * nothing else. Throws on an infrastructure failure, so the caller leaves
   * its completion marker off and a later delivery retries.
   */
  async run(slug: string, tenantId: string, incidentId: string, closeSeq: number): Promise<LearningRunResult> {
    if (!this.config.orgLearning.enabled) return { status: 'disabled' };

    const events = await this.incidents.getTimeline(slug, incidentId);
    if (isSyntheticRoom(events)) return { status: 'skipped-synthetic' };

    // FIRST, before anything is learned: bring what this incident already
    // taught in line with what is in its main context now. The detector only
    // reacts on the bus while an incident is closed, so a finding withdrawn
    // during a reopen was never acted on, and the first close's lesson stayed
    // active on a finding that was gone (FR-015).
    await this.downgrade.checkIncident(slug, tenantId, incidentId, 'throw');

    // A pass that already finished for this close only has its last two,
    // idempotent, steps left (it may have crashed between them).
    const existing = await this.reviews.get(tenantId, incidentId, closeSeq);
    if (existing?.status === 'complete' && existing.review) {
      await this.finish(slug, tenantId, incidentId, existing, existing.review);
      return { status: 'learned', reviewId: existing.id, generatedBy: existing.generatedBy, lessons: existing.review.lessons.length };
    }

    let stored = existing;
    if (!stored) {
      const admitted = await this.admittedClaims(slug, incidentId, events);
      if (admitted.claims.length === 0) return { status: 'empty' }; // nothing was in the main context at close
      stored = await this.draftAndKeep(slug, tenantId, incidentId, closeSeq, events, admitted);
    }

    // Admission is read AGAIN, just before anything is written. The model's
    // turn can take two minutes, and a finding withdrawn or quarantined in
    // that window must not be written as if it still stood. What was sampled
    // before the draft decided what the model was SHOWN; this decides what is
    // WRITTEN.
    const fresh = await this.incidents.getTimeline(slug, incidentId);
    const admitted = await this.admittedClaims(slug, incidentId, fresh);
    const review = await this.apply(slug, tenantId, incidentId, closeSeq, fresh, admitted, stored);
    await this.reviews.complete(tenantId, stored.id, review);
    await this.finish(slug, tenantId, incidentId, stored, review);
    return { status: 'learned', reviewId: stored.id, generatedBy: stored.generatedBy, lessons: review.lessons.length };
  }

  // ── what was admitted ─────────────────────────────────────────────────────

  /**
   * The findings in the room's main context at close, through the platform's
   * one admission chokepoint (`projectVetting` + `projectClaims` +
   * `classifyClaims`, the composition `incident-reader.ts`'s `managerBrief()`
   * uses), each with the subject its provenance derives. A claim that was
   * only staged, or quarantined, is not here and cannot be learned from.
   */
  private async admittedClaims(
    slug: string,
    incidentId: string,
    events: TimelineEvent[],
  ): Promise<{ claims: LearningClaim[]; admittedSeqs: Set<number>; quarantinedSeqs: Set<number>; view: AdmissionView }> {
    // A gate that cannot be read THROWS here. Reading it as "gate off" would
    // treat every staged claim as admitted and write it into memory; a failed
    // pass is retried, a wrong belief is not unlearned.
    const view = await projectAdmission(this.admission, slug, events, 'throw');
    const { admittedSeqs, quarantinedSeqs } = view;
    const inputs: ConfidenceInputs = { gateEnabled: view.gateEnabled, admittedSeqs, quarantinedSeqs, verifiedSeqs: view.verifiedSeqs };
    const classified = classifyClaims(toClaimLikes(view.claims as never), inputs); // quarantined claims are dropped inside this call
    const claimBySeq = new Map<number, Claim>(view.claims.map((c) => [c.seq, c]));
    const trigger = this.triggerEntity(events);

    const claims = classified
      .filter((c) => admittedSeqs.has(c.seq))
      .sort((a, b) => a.seq - b.seq)
      .slice(0, LEARNING_CAPS.claims)
      .map((c): LearningClaim => {
        const claim = claimBySeq.get(c.seq);
        const subject = claim ? deriveSubject(claim, events, incidentId) : { subjectType: 'other' as const, subjectKey: `incident-${incidentId}` };
        // A `service` subject is the resource the cited finding names.
        const resource = subject.subjectType === 'service' ? subject.subjectKey : undefined;
        return {
          seq: c.seq,
          kind: claim?.class ?? c.claimClass ?? 'causal',
          statement: clip(c.statement, LEARNING_CAPS.claimStatementChars),
          at: claim?.at || events.find((e) => e.seq === c.seq)?.occurredAt || new Date().toISOString(),
          subject,
          ...(resource ? { resource } : {}),
          ...(resource && trigger?.kind && resource.toLowerCase() === trigger.id.toLowerCase() ? { resourceKind: trigger.kind } : {}),
        };
      });
    return { claims, admittedSeqs, quarantinedSeqs, view };
  }

  private triggerEntity(events: readonly TimelineEvent[]): { id: string; kind?: string; label?: string } | null {
    const triggered = events.find((e) => e.type === 'incident.triggered');
    if (!triggered) return null;
    const entity = payloadOf(triggered)['entity'];
    if (typeof entity === 'string') {
      const id = entity.trim();
      return id && id !== 'unknown' ? { id } : null;
    }
    if (entity && typeof entity === 'object') {
      const e = entity as Record<string, unknown>;
      const id = text(e['id']);
      if (!id || id === 'unknown') return null;
      return { id, ...(text(e['kind']) ? { kind: text(e['kind']) } : {}), ...(text(e['label']) ? { label: text(e['label']) } : {}) };
    }
    return null;
  }

  // ── drafting ──────────────────────────────────────────────────────────────

  private async draftAndKeep(
    slug: string,
    tenantId: string,
    incidentId: string,
    closeSeq: number,
    events: TimelineEvent[],
    admitted: { claims: LearningClaim[]; admittedSeqs: Set<number>; quarantinedSeqs: Set<number>; view: AdmissionView },
  ): Promise<StoredLearningReview> {
    const { claims, admittedSeqs, quarantinedSeqs: quarantined, view } = admitted;
    // What the model reads is what an ownerless agent would be given
    // (`agentVisible`, with this room's own gate), minus the rows that only a
    // claim nobody admitted rests on, minus any row that repeats such a claim
    // word for word. Issue #2410: a staged finding's text reached the stored
    // review through its source row, which is not the claim.staged row.
    const heldSeqs = withheldSourceSeqs(view.claims, admittedSeqs, quarantined);
    const heldStatements = withheldStatements(events, admittedSeqs, quarantined);
    const repeatsWithheld = withheldMatcher(heldStatements, claims.map((c) => c.statement));
    const shown = agentVisible(events, undefined, view.agentVisibleOptions).filter((e) => !heldSeqs.has(e.seq ?? -1));
    const timeline = this.compactTimeline(shown, closeSeq, quarantined, repeatsWithheld);
    const remediations = this.remediations(shown, closeSeq).filter((r) => !repeatsWithheld(r.description));
    const trigger = this.triggerEntity(events);
    const state = await this.incidents.getState(slug, incidentId).catch(() => null);
    const title = text((state?.state as Record<string, unknown> | undefined)?.['title']);
    const severity = text((state?.state as Record<string, unknown> | undefined)?.['severity']);

    const knownElements = await this.knownElements(tenantId, claims, trigger);
    const knownBeliefs = await this.knownBeliefs(tenantId, incidentId, [title, trigger?.id ?? '', ...new Set(claims.map((c) => c.subject.subjectKey))].filter(Boolean).join(' '));
    const validation = { claims, timeline, knownBeliefs, knownElements, participantNames: this.participantNames(events), withheldStatements: heldStatements };

    // The finding's own type when the map knows the resource, so the fallback
    // does not call a known database a component.
    const typed = claims.map((c) => {
      if (!c.resource || c.resourceKind) return c;
      const known = knownElements.find((e) => e.key.toLowerCase() === c.resource!.toLowerCase() || e.title.toLowerCase() === c.resource!.toLowerCase());
      return known ? { ...c, resourceKind: known.type } : c;
    });
    const fallback = (): ValidatedLearningDraft => validateLearningDraft(buildDeterministicDraft({ claims: typed, trigger, remediations }), validation);

    const modelInput = {
      incident: { title, severity },
      claims: claims.map((c) => ({ seq: c.seq, kind: c.kind, statement: c.statement, ...(c.resource ? { resource: c.resource } : {}) })),
      timeline,
      remediations: remediations.map((r) => ({ seq: r.seq, description: r.description, applied: r.applied })),
      timings: computeLearningTimings(events, { closeSeq, admittedClaims: claims }),
      knownBeliefs: knownBeliefs.map((b) => ({ ref: b.ref, lens: b.lens, subject: b.subject, title: b.title, statement: b.statement, maturity: b.maturity })),
      knownElements,
    };
    let modelDraft = await this.modelDraft(modelInput, tenantId, incidentId);
    this.logDraft(incidentId, modelDraft, 1);
    // A THIN draft: admitted claims went in, and neither a narrative nor a lesson
    // came out. On production (2026-10-02) the model once answered with the
    // architecture alone; asked again with the same record it writes all of it.
    // So a thin draft is asked for once more before it is believed.
    if (claims.length > 0 && isThinDraft(modelDraft)) {
      this.logger.warn(`learning: the model draft for incident ${incidentId} has no narrative and no lesson for ${claims.length} admitted claims; asking once more`);
      const second = await this.modelDraft(modelInput, tenantId, incidentId);
      this.logDraft(incidentId, second, 2);
      if (second !== null && !isThinDraft(second)) modelDraft = second;
    }

    // The fallback is for a model that FAILED: the call errored or timed out,
    // it returned something that is not a draft, or validation refused every
    // lesson it wrote. A model that deliberately wrote no lesson gave an
    // answer ("empty lists are a valid answer"): its narrative is kept and no
    // lesson is written. Writing every admitted finding as a lesson anyway
    // would override the one judgment the model was asked for.
    let generatedBy: 'model' | 'fallback' = 'fallback';
    let draft: ValidatedLearningDraft;
    const shaped = modelDraft !== null && typeof modelDraft === 'object' && !Array.isArray(modelDraft);
    if (shaped) {
      const validated = validateLearningDraft(modelDraft, validation);
      const wrote = Array.isArray((modelDraft as Record<string, unknown>)['lessons']) ? ((modelDraft as Record<string, unknown>)['lessons'] as unknown[]).length : 0;
      if (wrote > 0 && validated.lessons.length === 0) {
        this.logger.warn(`learning: validation refused all ${wrote} lessons of the model draft for incident ${incidentId}; using the findings as stated`);
        draft = fallback();
      } else if (claims.length > 0 && isThinDraft(modelDraft)) {
        // Still thin after the second ask. The findings as stated are a better
        // record than an empty review; what the model did write about the
        // architecture passed validation, so it is kept.
        this.logger.warn(`learning: the model draft for incident ${incidentId} stayed thin; using the findings as stated and keeping its architecture`);
        const stated = fallback();
        const hasArchitecture = validated.elements.length > 0 || validated.relationships.length > 0;
        draft = hasArchitecture ? { ...stated, elements: validated.elements, relationships: validated.relationships } : stated;
      } else {
        generatedBy = 'model';
        draft = validated;
      }
    } else {
      draft = fallback();
    }
    draft = await this.relate(tenantId, draft);
    return this.reviews.saveDraft(tenantId, incidentId, closeSeq, generatedBy, draft);
  }

  /**
   * The host's own check for "this lesson says what an existing one says"
   * (review round 2026-10-02, L3). The model is asked to relate a lesson to a
   * known belief, and a live run showed it often does not: two incidents
   * about the same failure of the same service left two unrelated lessons.
   * So after validation, and before the draft is kept, each lesson with no
   * relation is compared with the active beliefs about the same subject, and
   * near-identical lessons within the draft are folded together
   * (`relateDraft`). Embeddings when the embedder answers, shared wording when
   * it does not; either way the same inputs give the same result, and the
   * result is stored with the draft, so a retry never matches differently.
   */
  private async relate(tenantId: string, draft: ValidatedLearningDraft): Promise<ValidatedLearningDraft> {
    if (draft.lessons.length === 0) return draft;
    const subjects = new Set(draft.lessons.map((l) => normalizeSubjectKey(l.subject.key)));
    const active = await this.store.listActive(tenantId);
    const sameSubject = active.filter((e) => subjects.has(normalizeSubjectKey(e.subjectKey))).slice(0, MATCH_CANDIDATES);

    const embed = async (value: string): Promise<number[] | null> =>
      withTimeout(
        Promise.resolve()
          .then(() => this.embedder.embed(value, { tenantId }))
          .catch(() => null),
        EMBED_TIMEOUT_MS,
        null,
      );
    // One at a time: a local embedder serves one request at a time anyway.
    const vectors: Array<number[] | null> = [];
    for (const lesson of draft.lessons) vectors.push(await embed(lessonText(lesson)));
    const candidates: MatchCandidate[] = [];
    for (const entry of sameSubject) {
      const value = `${entry.title}\n${entry.summary}`; // what `indexEntry` embeds for an entry
      candidates.push({ entryId: entry.id, title: entry.title, subjectKey: entry.subjectKey, text: value, vector: await embed(value) });
    }
    return relateDraft(draft, vectors, candidates, { maxDistance: this.config.orgLearning.mergeDistance, evidenceCap: LEARNING_CAPS.evidencePerItem });
  }

  /** The model's draft, or null for "use the fallback". Never throws: every
   * way the model path can fail ends in the deterministic one. */
  /** One line per model answer saying how much of each section came back, so a
   * draft that is missing sections is visible in the logs and not only in the
   * review a person happens to open. */
  private logDraft(incidentId: string, draft: unknown, attempt: number): void {
    if (draft === null || typeof draft !== 'object' || Array.isArray(draft)) {
      this.logger.log(`learning: no model draft for incident ${incidentId} (attempt ${attempt})`);
      return;
    }
    const d = draft as Record<string, unknown>;
    const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
    const arch = (d['architecture'] ?? {}) as Record<string, unknown>;
    this.logger.log(
      `learning: model draft for incident ${incidentId} (attempt ${attempt}): narrative ${count(d['narrative'])}, factors ${count(d['contributingFactors'])}, ` +
        `went well ${count(d['wentWell'])}, lessons ${count(d['lessons'])}, elements ${count(arch['elements'])}, relationships ${count(arch['relationships'])}, ` +
        `recommendations ${count(d['recommendations'])}`,
    );
  }

  private async modelDraft(input: Record<string, unknown>, tenantId: string, incidentId: string): Promise<unknown | null> {
    const { useModel, modelTimeoutMs } = this.config.orgLearning;
    if (!useModel) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    // Declared outside the try so the catch can mark the ledger row failed.
    let reservation: Reservation | undefined;
    try {
      const modelConfig = resolveModelProviderConfig(this.config);
      // The in-memory provider is a test double that answers nothing useful.
      if (modelConfig.name === 'memory') return null;
      // specs/20261010-cost-guardrails: one reservation per MODEL CALL (a thin draft is asked for a
      // second time, which is a second call and a second row). A refusal means no model call: the pass
      // falls back to the findings as stated, exactly as it does when the model fails, so a learning
      // pass is never lost to a limit, only made plainer.
      reservation = await this.guardrails?.reserve({ tenantId, kind: 'learning', incidentId, modelId: modelConfig.modelId });
      const engine = await loadDiagnosisEngine();
      const model = engine.buildModel(modelConfig);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`timed out after ${modelTimeoutMs} ms`));
        }, modelTimeoutMs);
      });
      return await Promise.race([
        engine.synthesizeLearningReview(model, input, {
          cancelSignal: controller.signal,
          ...(reservation && this.guardrails ? { budget: this.guardrails.buildBudget(reservation, tenantId, modelTimeoutMs) } : {}),
        }),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof AiGuardrailException) {
        this.logger.warn(`learning: the model call was refused by an AI guardrail (${err.refusal.code}), using the findings as stated`);
        return null;
      }
      if (isAgentBudgetStopped(err)) {
        // The budget cut the call short (finding 10). The engine throws instead of returning an empty
        // draft, so a stopped call is never mistaken for "the model found nothing". The ledger row was
        // already settled as `stopped`, so it is not marked failed.
        this.logger.warn(`learning: the model call was stopped by its budget (${err.stopped.code}), using the findings as stated`);
        return null;
      }
      // The engine's own `finally` settled the row as ok or stopped; a failed call overrides that.
      await reservation?.markFailed();
      this.logger.warn(`learning: model draft failed, using the findings as stated: ${errorMessage(err)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** At most 80 rows a reader needs to follow the incident, in order. Rows
   * that were quarantined are left out: the room rejected them. So is a row
   * `withholds` recognises, one that repeats a claim outside the main context. */
  private compactTimeline(
    events: readonly TimelineEvent[],
    closeSeq: number,
    quarantined: ReadonlySet<number>,
    withholds: (text: string) => boolean = () => false,
  ): LearningTimelineRow[] {
    const rows: Array<LearningTimelineRow & { priority: number }> = [];
    for (const e of events) {
      if (typeof e.seq !== 'number' || e.seq > closeSeq || quarantined.has(e.seq)) continue;
      const priority = TIMELINE_PRIORITY[e.type ?? ''];
      if (priority === undefined) continue;
      if (e.type === 'chat.message' && e.actorType !== 'human') continue;
      const summary = this.rowText(e);
      if (!summary) continue;
      // Checked on the whole row and on its bare words, before the row is cut
      // to 240 characters, so a long staged statement still matches.
      const bare = text(payloadOf(e)['text']) || text(payloadOf(e)['statement']) || text(payloadOf(e)['description']);
      if (withholds(summary) || (bare && withholds(bare))) continue;
      rows.push({ seq: e.seq, type: e.type ?? '', at: e.occurredAt ?? '', text: clip(summary, TIMELINE_TEXT_CHARS), priority });
    }
    return rows
      .sort((a, b) => a.priority - b.priority || a.seq - b.seq)
      .slice(0, LEARNING_CAPS.timelineRows)
      .sort((a, b) => a.seq - b.seq)
      .map(({ priority: _priority, ...row }) => row);
  }

  private rowText(e: TimelineEvent): string {
    const p = payloadOf(e);
    switch (e.type) {
      case 'incident.opened':
        return `Incident declared: ${text(p['title'])}`;
      case 'incident.triggered':
        return `Alert from ${text(p['source']) || 'a monitoring system'}: ${text(p['title'])}`;
      case 'status.changed':
        return [`Status changed to ${text(p['status'])}`, text(p['note'])].filter(Boolean).join('. ');
      case 'stage.changed':
        return `Stage changed to ${text(p['stage'])}`;
      case 'severity.changed':
        return `Severity set to ${text(p['severity'])}`;
      case 'remediation.applied-externally':
        return `A suggestion was applied outside Landfall: ${text(p['action']) || text(p['note'])}`;
      case 'remediation.proposed':
      case 'agent.remediation.proposed':
      case 'edge.action.proposed':
        return text(p['description']) ? `Suggested: ${text(p['description'])}` : '';
      case 'agent.finding':
      case 'edge.finding':
        return text(p['text']) ? `Finding${text(p['resource']) ? ` on ${text(p['resource'])}` : ''}: ${text(p['text'])}` : '';
      case 'agent.hypothesis.raised':
        return text(p['statement']) ? `Hypothesis: ${text(p['statement'])}` : '';
      case 'chat.message':
        return text(p['text']) ? `Chat: ${text(p['text'])}` : '';
      default:
        return '';
    }
  }

  /** Every suggestion of the incident, and whether a person recorded it as
   * applied. A later version of a Beacon lane (same `remediationId`) replaces
   * the earlier one, the same reading the room and the postmortem take. */
  private remediations(events: readonly TimelineEvent[], closeSeq: number): DeterministicRemediation[] {
    const inScope = events.filter((e) => typeof e.seq === 'number' && e.seq <= closeSeq);
    const applied = inScope.filter((e) => e.type === 'remediation.applied-externally').map(payloadOf);
    const byLane = new Map<string, DeterministicRemediation>();
    for (const e of inScope) {
      if (!SUGGESTION_TYPES.has(e.type ?? '')) continue;
      const p = payloadOf(e);
      // A lane with nothing evidence-backed in it suggests nothing.
      if (p['insufficientEvidence'] === true || p['kind'] === 'none' || p['dryRunPreview'] === '(no action)') continue;
      const description = text(p['description']);
      if (!description) continue;
      const remediationId = text(p['remediationId']);
      byLane.set(remediationId || `seq:${e.seq}`, {
        seq: e.seq!,
        description,
        applied: applied.some((a) => Number(a['sourceSeq']) === e.seq || (!!remediationId && a['remediationId'] === remediationId)),
        ...(p['temporary'] === true || p['track'] === 'mitigation' ? { temporary: true } : {}),
      });
    }
    return [...byLane.values()].sort((a, b) => a.seq - b.seq);
  }

  /** Everyone who took part, by the display name the server stamped on their
   * rows. A lesson that names one of them is dropped (FR-009). */
  private participantNames(events: readonly TimelineEvent[]): string[] {
    const names = new Set<string>();
    const add = (v: unknown): void => {
      const name = text(v);
      if (name) names.add(name);
    };
    for (const e of events) {
      const p = payloadOf(e);
      add(p['displayName']);
      for (const key of ['author', 'actor', 'focusedBy', 'by']) {
        const nested = p[key];
        if (nested && typeof nested === 'object') add((nested as Record<string, unknown>)['displayName']);
      }
    }
    return [...names];
  }

  /** Up to 40 resources the map holds: the ones this incident's findings or
   * alert name first, then the rest. */
  private async knownElements(tenantId: string, claims: readonly LearningClaim[], trigger: { id: string } | null): Promise<KnownElement[]> {
    const elements = await this.architecture.listActiveElements(tenantId).catch((err: unknown) => {
      this.logger.warn(`learning: could not read the architecture map: ${errorMessage(err)}`);
      return [];
    });
    const haystack = [...claims.map((c) => c.statement), ...claims.map((c) => c.resource ?? ''), trigger?.id ?? ''].join(' ').toLowerCase();
    const mentioned = (e: { elementKey: string; title: string }): boolean => haystack.includes(e.elementKey.toLowerCase()) || haystack.includes(e.title.toLowerCase());
    return [...elements]
      .sort((a, b) => Number(mentioned(b)) - Number(mentioned(a)) || a.title.localeCompare(b.title))
      .slice(0, LEARNING_CAPS.knownElements)
      .map((e) => ({ key: e.elementKey, type: e.elementType, title: e.title }));
  }

  /** Up to 12 beliefs a lesson may relate to: what this incident already
   * taught on an earlier close first, then what the memory finds relevant. */
  private async knownBeliefs(tenantId: string, incidentId: string, topic: string): Promise<KnownBelief[]> {
    const active = await this.store.listActive(tenantId);
    const own = active.filter((e) => e.sourceIncidentIds.includes(incidentId));
    const relevant = (await this.read.findRelevant(tenantId, topic || incidentId, LEARNING_CAPS.knownBeliefs).catch(() => [] as MemoryEntry[])).filter(
      // The read seam also merges architecture context in; that is not a belief.
      (e) => !isArchitectureEntryId(e.id) && active.some((a) => a.id === e.id),
    );
    const picked: MemoryEntry[] = [];
    for (const e of [...own, ...relevant]) if (!picked.some((p) => p.id === e.id)) picked.push(e);
    const beliefs = picked.slice(0, LEARNING_CAPS.knownBeliefs);
    const stats = await this.read.beliefStats(tenantId, beliefs).catch(() => new Map());
    return beliefs.map((e, i) => ({
      ref: `B${i + 1}`,
      entryId: e.id,
      title: e.title,
      statement: clip(e.summary, LEARNING_CAPS.statementChars),
      lens: e.lens ?? null,
      subject: { type: e.subjectType, key: e.subjectKey },
      maturity: stats.get(e.id)?.maturity ?? 'seedling',
    }));
  }

  // ── applying ──────────────────────────────────────────────────────────────

  private async apply(
    slug: string,
    tenantId: string,
    incidentId: string,
    closeSeq: number,
    events: TimelineEvent[],
    admitted: { claims: LearningClaim[]; admittedSeqs: Set<number> },
    stored: StoredLearningReview,
  ): Promise<StoredReviewBody> {
    const draft = stored.draft;
    const claimAt = new Map(admitted.claims.map((c) => [c.seq, c.at]));

    // A finding can lose admission between the draft and a retried apply; the
    // lesson built on it is then not written (and the guard below would
    // refuse it anyway).
    const lessons = draft.lessons.filter((l) => l.evidence.some((e) => admitted.admittedSeqs.has(e.seq)));
    const stillAdmitted = lessons.map((l) => ({ ...l, evidence: l.evidence.filter((e) => admitted.admittedSeqs.has(e.seq)) }));

    // The beliefs this incident was offered or retrieved. An incident that was
    // shown a belief is not independent evidence for it (a belief never
    // confirms itself): agreeing with one is recorded as a helpful USE in
    // `recordOutcomes`, and adds nothing to the belief.
    const citedEntryIds = new Set((await this.store.findCitations(tenantId, { citingIncidentId: incidentId })).map((c) => c.entryId));
    const plan = buildLearningWrites(stillAdmitted, await this.existingBeliefs(tenantId, incidentId, stillAdmitted.flatMap((l) => (l.relatesTo ? [l.relatesTo.entryId] : []))), {
      incidentId,
      newId: () => randomUUID(),
      evidenceAt: (seq) => claimAt.get(seq) ?? new Date().toISOString(),
      // One incident's conclusion is unconfirmed until a second incident
      // supports it, whether a model worded it or it is the finding as stated.
      newConfidence: 'unconfirmed',
      citedEntryIds,
    });

    const guarded = withAdmissionGuard(this.store, (_tenant, ref) => ref.incidentId === incidentId && admitted.admittedSeqs.has(ref.seq));
    const refused = new Set<number>();
    for (const [i, lessonPlan] of plan.lessons.entries()) {
      try {
        for (const write of lessonPlan.writes) await guarded.applyWrite(tenantId, write, LEARNING_ACTOR);
        for (const link of lessonPlan.links) await this.store.link(tenantId, link, LEARNING_ACTOR);
      } catch (err) {
        // Only a refused claim is the lesson's own problem. Anything else is
        // the store's, and the whole pass is retried from the kept draft.
        if (!(err instanceof MemoryAdmissionError)) throw err;
        refused.add(i);
        this.logger.warn(`learning: a lesson of incident ${incidentId} was refused by the admission guard: ${err.message}`);
      }
    }

    const state = await this.incidents.getState(slug, incidentId).catch(() => null);
    const stateRecord = (state?.state ?? {}) as Record<string, unknown>;
    const label = [text(stateRecord['displayId']), text(stateRecord['title'])].filter(Boolean).join(': ') || `Incident ${incidentId}`;
    const elements = draft.elements.filter((e) => e.evidence.some((ev) => admitted.admittedSeqs.has(ev.seq)));
    const relationships = draft.relationships.filter((r) => r.evidence.some((ev) => admitted.admittedSeqs.has(ev.seq)));
    const withAt = (evidence: Array<{ seq: number; quote: string }>): Array<{ seq: number; quote: string; at: string }> =>
      evidence.filter((e) => admitted.admittedSeqs.has(e.seq)).map((e) => ({ seq: e.seq, quote: e.quote, at: claimAt.get(e.seq) ?? new Date().toISOString() }));
    const observed =
      elements.length || relationships.length
        ? await this.architecture.observeFromIncident(tenantId, {
            incidentId,
            // What this close creates is stamped with it, so a pass retried
            // after a crash still reports its own new assumptions as new.
            closeSeq,
            label,
            actor: LEARNING_ACTOR,
            elements: elements.map((e) => ({
              key: e.key,
              elementType: e.type,
              ...(e.externalKind ? { externalKind: e.externalKind } : {}),
              title: e.title,
              reasoning: e.reasoning,
              evidence: withAt(e.evidence),
            })),
            relationships: relationships.map((r) => ({ fromKey: r.from, toKey: r.to, reasoning: r.reasoning, evidence: withAt(r.evidence) })),
          })
        : { sourceId: '', elements: [], relationships: [] };

    // A recommendation keeps its lesson by that lesson's place in the draft.
    const planIndexOfDraftLesson = new Map<number, number>();
    draft.lessons.forEach((l, draftIndex) => {
      const i = lessons.indexOf(l);
      if (i >= 0) planIndexOfDraftLesson.set(draftIndex, i);
    });
    const entryOf = (draftIndex: number | undefined): string | null => {
      const i = draftIndex === undefined ? undefined : planIndexOfDraftLesson.get(draftIndex);
      return i === undefined || refused.has(i) ? null : plan.lessons[i].entryId;
    };
    const improvementIds = await this.improvements.upsertFromReview(
      tenantId,
      incidentId,
      draft.recommendations.map((r) => ({ kind: r.kind, title: r.title, endState: r.endState, priority: r.priority, sourceEntryId: entryOf(r.lessonIndex) })),
    );

    return {
      narrative: draft.narrative,
      contributingFactors: draft.contributingFactors,
      wentWell: draft.wentWell,
      timings: computeLearningTimings(events, { closeSeq, admittedClaims: admitted.claims }),
      lessons: stillAdmitted.flatMap((l, i) => {
        const lessonPlan = plan.lessons[i];
        // A belief retired on this very finding is not learned again, and is
        // not reported as if it had been.
        if (lessonPlan.skipped || !lessonPlan.outcome) return [];
        return [
          {
            entryId: refused.has(i) ? null : lessonPlan.entryId,
            lens: l.lens,
            title: l.title,
            statement: l.statement,
            reasoning: l.reasoning,
            subject: l.subject,
            outcome: lessonPlan.outcome,
            evidence: l.evidence,
            ...(l.relatesTo ? { relatesTo: l.relatesTo } : {}),
          },
        ];
      }),
      architecture: {
        elements: elements.map((e, i) => ({
          elementId: observed.elements[i]?.elementId ?? null,
          key: e.key,
          type: observed.elements[i]?.elementType ?? e.type,
          // What the map calls it, when the map already knew it.
          title: observed.elements[i]?.title ?? e.title,
          reasoning: e.reasoning,
          isNew: observed.elements[i]?.isNew ?? false,
          evidence: e.evidence,
        })),
        relationships: relationships.map((r, i) => ({
          relationshipId: observed.relationships[i]?.relationshipId ?? null,
          fromTitle: observed.relationships[i]?.fromTitle ?? r.from,
          toTitle: observed.relationships[i]?.toTitle ?? r.to,
          reasoning: r.reasoning,
          isNew: observed.relationships[i]?.isNew ?? false,
          evidence: r.evidence,
        })),
      },
      recommendations: draft.recommendations.map((r, i) => ({ improvementId: improvementIds[i] ?? null, kind: r.kind, title: r.title, endState: r.endState, priority: r.priority })),
      dropped: draft.dropped + (draft.lessons.length - lessons.length),
    };
  }

  /**
   * What the merge rules read: every active belief, plus (any status) the
   * lessons that already rest on this incident and the beliefs the draft
   * relates to. The last two are what make a second run for the same close a
   * no-op and keep a retired belief from being learned again from the same
   * finding. Each belief a lesson relates to carries its real maturity (its
   * uses included), because only an untouched SEEDLING may be superseded.
   */
  private async existingBeliefs(tenantId: string, incidentId: string, relatedIds: readonly string[]): Promise<BeliefForLearning[]> {
    const active: BeliefForLearning[] = await this.store.listExistingForExtraction(tenantId);
    const known = new Set(active.map((e) => e.id));
    const all = await this.store.listAll(tenantId);
    const restsOnThis = (e: MemoryEntry): boolean => e.sourceIncidentIds.includes(incidentId) || (e.evidence ?? []).some((ev) => ev.incidentId === incidentId);
    const extra = all.filter((e) => !known.has(e.id) && (relatedIds.includes(e.id) || (e.kind === 'lesson' && restsOnThis(e))));
    const narrow: BeliefForLearning[] = [];
    for (const e of extra) {
      // The findings the entry was WRITTEN from, from its own history. A
      // backend with no history can only offer the first finding it stores.
      const history = await this.store.listEvents(tenantId, e.id);
      const primary = history.filter((h) => SUPPORTING_EVENT_TYPES.has(h.eventType) && h.sourceClaimRef).map((h) => h.sourceClaimRef!);
      narrow.push({
        id: e.id,
        subjectType: e.subjectType,
        subjectKey: e.subjectKey,
        status: e.status,
        confidence: e.confidence,
        title: e.title,
        summary: e.summary,
        sourceClaimRefs: history.length > 0 ? primary : (e.evidence ?? []).slice(0, 1).map((ev) => ({ incidentId: ev.incidentId, seq: ev.seq })),
        sourceIncidentIds: e.sourceIncidentIds,
        kind: e.kind,
        lens: e.lens ?? null,
        evidence: e.evidence ?? [],
        humanTouched: !!e.createdByName || e.humanCorrected === true,
        supersededBy: e.supersededBy ?? null,
      });
    }
    const beliefs = [...active, ...narrow];
    if (relatedIds.length === 0) return beliefs;
    const stats = await this.read.beliefStats(
      tenantId,
      all.filter((e) => relatedIds.includes(e.id)),
    );
    return beliefs.map((b) => (stats.has(b.id) ? { ...b, maturity: stats.get(b.id)!.maturity } : b));
  }

  // ── after the review is stored ────────────────────────────────────────────

  /** The two steps that follow a complete review. Both are idempotent, so a
   * pass that died between them is finished by the next call. */
  private async finish(slug: string, tenantId: string, incidentId: string, stored: StoredLearningReview, review: StoredReviewBody): Promise<void> {
    await this.recordOutcomes(tenantId, incidentId, review);
    await this.appendLearned(slug, incidentId, stored, review);
  }

  /**
   * What this incident showed about each belief it had been offered (FR-025):
   * `helped` when the incident confirmed or refined it, `wrong` when it
   * contradicted or replaced it, `did_not_apply` otherwise.
   *
   * A belief this same incident taught on an earlier close gets no outcome:
   * a belief never confirms itself (research.md G, rule 5).
   */
  private async recordOutcomes(tenantId: string, incidentId: string, review: StoredReviewBody): Promise<void> {
    const offered = await this.store.findCitations(tenantId, { citingIncidentId: incidentId });
    if (offered.length === 0) return;
    const helped = new Set<string>();
    const wrong = new Set<string>();
    for (const l of review.lessons) {
      if (l.entryId && (l.outcome === 'corroborated' || l.outcome === 'refined')) helped.add(l.entryId);
      if (!l.relatesTo) continue;
      if (l.relatesTo.relation === 'confirms' || l.relatesTo.relation === 'refines') helped.add(l.relatesTo.entryId);
      else wrong.add(l.relatesTo.entryId);
    }
    for (const citation of offered) {
      const entry = await this.store.getById(tenantId, citation.entryId);
      if (!entry) continue;
      const others = entry.sourceIncidentIds.filter((id) => id !== incidentId);
      if (entry.sourceIncidentIds.length > 0 && others.length === 0 && !entry.createdByName) continue; // this incident's own lesson
      const outcome: MemoryUseOutcome = wrong.has(citation.entryId) ? 'wrong' : helped.has(citation.entryId) ? 'helped' : 'did_not_apply';
      if (citation.outcome !== outcome) await this.store.recordCitationOutcome(tenantId, citation.entryId, incidentId, outcome);
    }
  }

  /** ONE `memory.learned` per close: an informational card, no controls. Not
   * appended when the pass wrote nothing at all, because a card that says
   * nothing was learned is noise in the room. */
  private async appendLearned(slug: string, incidentId: string, stored: StoredLearningReview, review: StoredReviewBody): Promise<void> {
    const payload: MemoryLearnedPayload = {
      closeSeq: stored.closeSeq,
      reviewId: stored.id,
      generatedBy: stored.generatedBy,
      lessons: review.lessons
        .filter((l): l is typeof l & { entryId: string } => !!l.entryId)
        .slice(0, LEARNING_CAPS.lessons)
        .map((l) => ({ entryId: l.entryId, title: l.title, lens: l.lens, outcome: l.outcome })),
      architecture: {
        elements: review.architecture.elements.filter((e) => e.isNew).length,
        relationships: review.architecture.relationships.filter((r) => r.isNew).length,
      },
      improvements: review.recommendations.filter((r) => r.improvementId).length,
    };
    if (payload.lessons.length + payload.architecture.elements + payload.architecture.relationships + payload.improvements === 0) return;
    MemoryLearnedPayloadSchema.parse(payload);

    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      if (tl.some((e) => e.type === LEARNED_EVENT && payloadOf(e)['closeSeq'] === stored.closeSeq)) return; // already said
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: LEARNED_EVENT, expectedSeq, payload: payload as unknown as Record<string, unknown> }, LEARNING_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue; // someone else just appended: re-read and reassess
        throw e;
      }
    }
    this.logger.warn(`learning: could not append ${LEARNED_EVENT} for incident ${incidentId} after retries`);
  }

  // ── the read behind GET /o/:slug/incidents/:incidentId/learning ───────────

  /**
   * `none` (never closed), `pending` (closed, the pass has not finished),
   * `complete` (a review is stored for the latest close) or `empty` (the pass
   * ran for the latest close and stored nothing: nothing was admitted, the
   * room was a demo, or learning is off).
   */
  async getLearning(slug: string, tenantId: string, incidentId: string): Promise<LearningStatusResponse> {
    const events = await this.incidents.getTimeline(slug, incidentId); // 404s on an unknown incident
    const closeSeq = closingSeqOf(events);
    if (closeSeq < 0) return { status: 'none' };

    const stored = await this.reviews.get(tenantId, incidentId, closeSeq);
    if (stored?.status === 'complete' && stored.review) {
      const [org, incident] = await Promise.all([
        orgByTenantId(this.prisma, tenantId, { name: true }),
        withTenant(this.prisma, tenantId, (tx) => tx.incident.findFirst({ where: { tenantId, id: incidentId }, select: { number: true } })),
      ]);
      const review: LearningReview = {
        id: stored.id,
        incidentId,
        incidentDisplayId: incident ? formatIncidentDisplayId(org?.name ?? '', incident.number) : null,
        closeSeq,
        generatedBy: stored.generatedBy,
        createdAt: stored.createdAt.toISOString(),
        ...stored.review,
      };
      return { status: 'complete', review };
    }
    if (stored) return { status: 'pending' }; // drafted, still being applied

    // The reactor writes its completion marker after the pass returns, review
    // or not, and since the review round of 2026-10-02 the marker says how
    // the pass ended. A marker for this close with no review means the pass
    // stored nothing; no marker means it has not finished.
    const marker = events.find((e) => {
      if (e.type !== COMPLETED_EVENT) return false;
      const marked = payloadOf(e)['closeSeq'];
      return typeof marked === 'number' ? marked >= closeSeq : typeof e.seq === 'number' && e.seq > closeSeq;
    });
    if (!marker) return { status: 'pending' };
    const reason = this.emptyReason(payloadOf(marker)['result'], events);
    return { status: 'empty', ...(reason ? { reason } : {}) };
  }

  /** Why a finished pass stored no review, from how the pass said it ended.
   * A marker with no result was written before the learning cycle existed. */
  private emptyReason(result: unknown, events: readonly TimelineEvent[]): LearningEmptyReason | undefined {
    if (result === 'skipped-synthetic' || isSyntheticRoom(events)) return 'demo';
    if (result === 'disabled') return 'disabled';
    if (result === 'empty') return 'nothing-admitted';
    return result === undefined ? 'before-feature' : undefined;
  }
}
