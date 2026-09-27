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
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { ObjectStore } from '../object-store/object-store.port';
import { loadDiagnosisEngine } from '../diagnosis/esm-loader';
import { resolveModelProviderConfig } from '../diagnosis/resolve-model-provider';
import { EdgeRedactionViolation, checkNoResidualSecrets, redactText } from '@landfall/edge-redaction';
import { PostgresArchitectureMapStore } from './postgres-architecture-map-store';
import { normalizeElementKey, type ArchitectureElementType } from '@landfall/architecture-map';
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

  private async ingest(tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null }): Promise<void> {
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
    const model = engine.buildModel(modelConfig);

    let extraction: { elements: Array<{ elementType: string; elementKey: string; title: string; summary: string; externalKind?: string }>; relationships: Array<{ fromElementKey: string; toElementKey: string }> };
    try {
      extraction = await engine.extractArchitecture(model, {
        text: rawText,
        imageBytes: isImage || source.contentType === 'application/pdf' ? new Uint8Array(stored.bytes) : undefined,
        imageFormat: isImage ? (source.contentType ?? '').split('/')[1] : undefined,
      });
    } catch (e) {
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
}
