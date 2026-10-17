// architecture-ingest-consumer.service.ts — S2/R21 (senior design review):
// the background-worker's durable consumer for architecture-document
// ingestion. Registered as a root `provider` of `WorkerAppModule` ONLY —
// never dual-imported into `AppModule` — mirroring `MappingPassConsumerService`'s
// own placement for its structurally identical `on-demand` trigger (the
// sibling 20260825-architecture-auto-mapping feature's own freshly-corrected
// `mapping-pass-lifecycle.md`): a genuine durable-queue consumer with no
// `runsBackgroundRole` backstop of its own reason to exist inside core-api at
// all, so module exclusivity alone is the enforcement boundary (unlike
// `DiagnosisConsumerService`, which is dual-purpose enough to warrant a
// second, redundant role check — not needed here).
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the guard asked before the vision/text extraction call.
import { AiGuardrailsService, type Reservation } from '../ai-guardrails/ai-guardrails.service';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { isAgentBudgetStopped } from '../ai-guardrails/agent-budget-stopped';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { ObjectStore } from '../object-store/object-store.port';
import { loadDiagnosisEngine } from '../diagnosis/esm-loader';
import { resolveModelProviderConfig } from '../diagnosis/resolve-model-provider';
import { EdgeRedactionViolation, checkNoResidualSecrets, redactText } from '@landfall/edge-redaction';
import { PostgresArchitectureMapStore } from './postgres-architecture-map-store';
import { normalizeElementKey, planBusinessExtraction, type ArchitectureElementType } from '@landfall/architecture-map';
import { isBusinessImpactEnabled } from '../business-impact/business-impact-flag';
import { errorMessage } from '../common/error-message';

export const ARCHITECTURE_INGEST_REQUESTED = 'architecture.source.ingest-requested';
const FILTER_SUBJECT = 'landfall.events.*.architecture-source.>';
const DURABLE_NAME = 'background-worker-architecture-ingest';
const ACK_WAIT_MS = 10 * 60_000; // generous — vision extraction on a large PDF can be slow

export interface ArchitectureIngestRequested {
  tenantId: string;
  sourceId: string;
}

/** Text vs. image content types this consumer knows how to read (research.md R2/R5). */
const IMAGE_CONTENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

@Injectable()
export class ArchitectureIngestConsumerService implements OnModuleInit {
  private readonly logger = new Logger(ArchitectureIngestConsumerService.name);

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly objectStore: ObjectStore,
    private readonly store: PostgresArchitectureMapStore,
    private readonly config: AppConfigService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the consumer without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the worker's real module graph.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.bus.subscribeDurable(FILTER_SUBJECT, {
      durableName: DURABLE_NAME,
      ackWaitMs: ACK_WAIT_MS,
      handler: (event, ack) => this.onJob(event, ack),
    });
    this.logger.log(`architecture ingest consumer started (${DURABLE_NAME} on ${FILTER_SUBJECT})`);
  }

  private async onJob(event: DomainEvent, ack: () => void): Promise<void> {
    if (event.type !== ARCHITECTURE_INGEST_REQUESTED) {
      ack();
      return;
    }
    const job = event.payload as unknown as ArchitectureIngestRequested;
    try {
      const source = await this.store.getSource(job.tenantId, job.sourceId);
      if (!source || source.status !== 'pending') {
        // Already processed by an earlier delivery, or was a 'duplicate' — idempotent no-op.
        ack();
        return;
      }
      await this.store.markProcessing(job.tenantId, job.sourceId);
      await this.ingest(job.tenantId, source);
      ack();
    } catch (e) {
      // No ack: JetStream redelivers after ackWaitMs; a stall past that
      // window is caught separately by ArchitectureIngestRecoverySweep
      // (S2/R21) — this consumer itself never blindly retries a poison-pill
      // document forever.
      this.logger.warn(`architecture ingest job failed for source ${job.sourceId}: ${errorMessage(e)}`);
    }
  }

  private async ingest(tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null; domain?: string }): Promise<void> {
    // specs/20261017-business-process-impact: a business document is read only while the feature is on.
    if (source.domain === 'business' && !isBusinessImpactEnabled()) {
      await this.store.markFailed(tenantId, source.id, 'business documents are not enabled for this deployment');
      return;
    }
    if (!source.objectKey) {
      await this.store.markFailed(tenantId, source.id, 'no stored bytes to extract from');
      return;
    }
    const stored = await this.objectStore.get(source.objectKey);
    if (!stored) {
      await this.store.markFailed(tenantId, source.id, 'stored bytes were not found (object store inconsistency)');
      return;
    }

    const isImage = IMAGE_CONTENT_TYPES.has(source.contentType ?? '');
    // research.md R5/R18: native text for text/markdown/PDF-with-text-layer;
    // vision extraction for images. A PDF's own text-layer extraction is a
    // v1.1 refinement (T027/T028 in tasks.md) — v1 here treats a PDF as
    // vision input too, via the same extractArchitecture call, so no
    // document type silently produces nothing.
    const rawText = isImage || source.contentType === 'application/pdf' ? '' : stored.bytes.toString('utf-8');

    const engine = await loadDiagnosisEngine();
    const modelConfig = resolveModelProviderConfig(this.config);

    // specs/20261010-cost-guardrails: ask the guard before the (vision) call. A refusal is a permanent
    // answer for this delivery, like a residual secret below: mark the source failed with the reason
    // and return, so the job is acked and not redelivered. The person who uploaded it sees why in the
    // document's status, and can upload again when the limit has freed up.
    let reservation: Reservation | undefined;
    try {
      reservation = await this.guardrails?.reserve({ tenantId, kind: 'architecture_ingest', modelId: modelConfig.modelId });
    } catch (e) {
      if (e instanceof AiGuardrailException) {
        await this.store.markFailed(tenantId, source.id, `not read: ${e.refusal.message}`);
        return;
      }
      throw e;
    }
    const model = engine.buildModel(modelConfig);

    if (source.domain === 'business') {
      await this.ingestBusiness(tenantId, source, { engine, model, reservation, rawText, isImage, bytes: stored.bytes });
      return;
    }

    let extraction: { elements: Array<{ elementType: string; elementKey: string; title: string; summary: string; externalKind?: string }>; relationships: Array<{ fromElementKey: string; toElementKey: string }> };
    try {
      extraction = await engine.extractArchitecture(model, {
        text: rawText,
        imageBytes: isImage || source.contentType === 'application/pdf' ? new Uint8Array(stored.bytes) : undefined,
        imageFormat: isImage ? (source.contentType ?? '').split('/')[1] : undefined,
        // The call's ceiling, the fair share of the Bedrock quota, and the ledger settle when it ends.
        ...(reservation && this.guardrails ? { budget: this.guardrails.buildBudget(reservation, tenantId) } : {}),
      });
    } catch (e) {
      if (isAgentBudgetStopped(e)) {
        // The budget cut the read short (finding 10): the document was NOT read, so it is marked failed
        // with the reason rather than recorded as "no architecture content". The engine already settled
        // the ledger row as `stopped`.
        await this.store.markFailed(tenantId, source.id, `not read: ${e.stopped.message}`);
        return;
      }
      // The engine's own `finally` settled the row as ok or stopped; a failed call overrides that.
      await reservation?.markFailed();
      await this.store.markFailed(tenantId, source.id, `extraction failed: ${errorMessage(e)}`);
      return;
    }

    // research.md R3: redact-then-verify (libs/edge-redaction's own
    // serializeCapture idiom, reimplemented inline here since that function
    // is JSON-shaped and this is a plain string) BEFORE anything derived
    // from this text is persisted.
    const textForRedaction = rawText || JSON.stringify(extraction);
    const redaction = redactText(textForRedaction);
    const residualCheck = checkNoResidualSecrets(redaction.value);
    if (!residualCheck.ok) {
      // A residual secret is a permanent problem for THIS document, not a
      // transient one — mark it failed (and ack, via the normal return path)
      // rather than leaving it for JetStream to redelivery-loop forever
      // (FR-004's "reject... stating why", applied to a post-redaction
      // failure rather than an upload-time rejection).
      await this.store.markFailed(tenantId, source.id, new EdgeRedactionViolation(residualCheck.kind).message);
      return;
    }

    if (extraction.elements.length === 0) {
      await this.store.markProcessedEmpty(tenantId, source.id, 'no architecture content could be extracted from this document');
      return;
    }

    const elementIdByKey = new Map<string, string>();
    for (const el of extraction.elements) {
      const elementKey = normalizeElementKey(el.elementKey);
      const { element } = await this.store.upsertElement(
        tenantId,
        { elementType: el.elementType as ArchitectureElementType, elementKey, title: el.title, summary: el.summary ?? '', externalKind: el.externalKind as 'managed' | 'saas' | undefined, confidence: 'established' },
        `system:extraction:${source.id}`,
        source.id,
      );
      elementIdByKey.set(elementKey, element.id);
    }
    const survivingElementKeys = [...elementIdByKey.keys()];
    const survivingRelationshipKeys: string[] = [];

    for (const rel of extraction.relationships) {
      const fromId = elementIdByKey.get(normalizeElementKey(rel.fromElementKey));
      const toId = elementIdByKey.get(normalizeElementKey(rel.toElementKey));
      if (!fromId || !toId) continue; // extraction referenced a key it didn't also emit as an element — skip defensively
      const { relationship } = await this.store.upsertRelationship(tenantId, { fromElementId: fromId, toElementId: toId, relationshipType: 'depends_on', confidence: 'established' }, `system:extraction:${source.id}`, source.id);
      survivingRelationshipKeys.push(relationship.relationshipKey);
    }

    if (source.supersedesSourceId) {
      await this.store.applyDeletionPass(tenantId, source.supersedesSourceId, source.id, survivingElementKeys, survivingRelationshipKeys);
    }

    await this.store.markProcessed(tenantId, source.id, redaction.value, redaction.redactionCount);
  }

  /**
   * specs/20261017-business-process-impact (research.md R7): a business document yields business
   * processes and what they rely on. The model's output is a claim about the document, so the pure
   * planner checks every name against the document text before anything is stored. A dependency that
   * resolves to nothing already in the map is dropped, never created. A process or profile a person
   * has corrected is left alone.
   */
  private async ingestBusiness(
    tenantId: string,
    source: { id: string; supersedesSourceId: string | null; contentType: string | null },
    ctx: {
      engine: Awaited<ReturnType<typeof loadDiagnosisEngine>>;
      model: unknown;
      reservation: Reservation | undefined;
      rawText: string;
      isImage: boolean;
      bytes: Buffer;
    },
  ): Promise<void> {
    const { engine, model, reservation, rawText, isImage, bytes } = ctx;
    const isPdf = source.contentType === 'application/pdf';

    let extraction: Awaited<ReturnType<typeof engine.extractBusinessProcesses>>;
    try {
      extraction = await engine.extractBusinessProcesses(model, {
        text: rawText,
        imageBytes: isImage || isPdf ? new Uint8Array(bytes) : undefined,
        imageFormat: isImage ? (source.contentType ?? '').split('/')[1] : undefined,
        ...(reservation && this.guardrails ? { budget: this.guardrails.buildBudget(reservation, tenantId) } : {}),
      });
    } catch (e) {
      if (isAgentBudgetStopped(e)) {
        await this.store.markFailed(tenantId, source.id, `not read: ${e.stopped.message}`);
        return;
      }
      await reservation?.markFailed();
      await this.store.markFailed(tenantId, source.id, `extraction failed: ${errorMessage(e)}`);
      return;
    }

    const redaction = redactText(rawText || JSON.stringify(extraction));
    const residualCheck = checkNoResidualSecrets(redaction.value);
    if (!residualCheck.ok) {
      await this.store.markFailed(tenantId, source.id, new EdgeRedactionViolation(residualCheck.kind).message);
      return;
    }

    const plan = planBusinessExtraction(extraction, {
      documentText: rawText,
      existing: await this.store.listActiveElements(tenantId),
      redact: (text) => redactText(text).value,
    });
    if (plan.dropped.processes.length || plan.dropped.links.length) {
      this.logger.warn(
        `business document ${source.id}: dropped ${plan.dropped.processes.length} process(es) and ${plan.dropped.links.length} link(s) not supported by the document text`,
      );
    }
    if (plan.processes.length === 0) {
      await this.store.markProcessedEmpty(tenantId, source.id, 'no business processes could be extracted from this document');
      return;
    }

    const actor = `system:extraction:${source.id}`;
    const idByKey = new Map<string, string>();
    for (const p of plan.processes) {
      const { element } = await this.store.upsertElement(
        tenantId,
        { elementType: 'business_process', elementKey: p.key, title: p.title, summary: p.summary, confidence: 'established' },
        actor,
        source.id,
      );
      idByKey.set(p.key, element.id);
      const hasProfile = Object.values(p.profile).some((v) => v !== null);
      if (hasProfile && !element.humanCorrected) await this.store.setProcessProfile(tenantId, element.id, p.profile, actor);
    }

    const survivingRelationshipKeys: string[] = [];
    for (const link of plan.links) {
      const fromId = idByKey.get(link.processKey);
      const toId = link.target.kind === 'element' ? link.target.elementId : idByKey.get(link.target.processKey);
      if (!fromId || !toId || fromId === toId) continue;
      const { relationship } = await this.store.upsertRelationship(
        tenantId,
        { fromElementId: fromId, toElementId: toId, relationshipType: 'depends_on', confidence: 'established' },
        actor,
        source.id,
      );
      survivingRelationshipKeys.push(relationship.relationshipKey);
    }

    if (source.supersedesSourceId) {
      await this.store.applyDeletionPass(tenantId, source.supersedesSourceId, source.id, [...idByKey.keys()], survivingRelationshipKeys);
    }
    await this.store.markProcessed(tenantId, source.id, redaction.value, redaction.redactionCount);
  }
}
