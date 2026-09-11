// redaction.spec.ts — specs/20260825-architecture-map T026 (+ T027's
// processed_empty case). Offline unit coverage of the ingest consumer's
// redact-before-persist path (`ArchitectureIngestConsumerService`'s private
// `ingest`, research.md R3): a synthetic credential embedded in the document
// text must never reach `ArchitectureMapStore.markProcessed`'s `redactedText`
// argument — the ONE place this feature ever writes text derived from an
// uploaded document.
//
// No Nest DI container, matching this codebase's own established pattern for
// a consumer that reaches `./esm-loader` (see chat-reaction.service.spec.ts's
// own header comment) — `./esm-loader` is module-mocked, every other
// dependency is a hand-built jest.fn() fake.
import { REDACTION_MARKER } from '@landfall/edge-redaction';
import { ArchitectureIngestConsumerService } from '../architecture-ingest-consumer.service';
import type { PostgresArchitectureMapStore } from '../postgres-architecture-map-store';
import type { ObjectStore } from '../../object-store/object-store.port';
import type { AppConfigService } from '@landfall/config';
import type { EventBus } from '@landfall/events';

const mockExtractArchitecture = jest.fn();
jest.mock('../../diagnosis/esm-loader', () => ({
  loadDiagnosisEngine: jest.fn(async () => ({
    buildModel: () => ({}),
    extractArchitecture: mockExtractArchitecture,
  })),
}));

// A pure function of `config.modelProvider` (resolve-model-provider.ts) — no
// need to mock the module, just supply a minimal ollama-shaped config.
function makeConfig(): AppConfigService {
  return {
    modelProvider: { name: 'ollama', ollama: { modelId: 'test-model', baseUrl: 'http://localhost:11434' } },
  } as unknown as AppConfigService;
}

function makeStore() {
  return {
    markProcessing: jest.fn(async () => undefined),
    markProcessed: jest.fn(async () => undefined),
    markProcessedEmpty: jest.fn(async () => undefined),
    markFailed: jest.fn(async () => undefined),
    upsertElement: jest.fn(async (_t: string, candidate: { elementKey: string }) => ({
      element: { id: `el-${candidate.elementKey}`, elementKey: candidate.elementKey },
    })),
    upsertRelationship: jest.fn(async () => ({ relationship: { id: 'rel-1', relationshipKey: 'k' } })),
    applyDeletionPass: jest.fn(async () => undefined),
  } as unknown as PostgresArchitectureMapStore;
}

// A synthetic AWS access-key-shaped credential — matches
// `libs/edge-redaction/src/redactors.ts`'s own AKIA pattern
// (`AKIA[A-Z0-9]{12,}`), never a real one.
const SYNTHETIC_SECRET = 'AKIAABCDEFGHIJKLMNOP';

describe('ArchitectureIngestConsumerService — redact-before-persist (T026)', () => {
  beforeEach(() => {
    mockExtractArchitecture.mockReset();
  });

  it('redacts a synthetic credential before it is ever written to ArchitectureSource.redactedText', async () => {
    const rawText = `# Topology\n\nThe checkout service's DB uses credential ${SYNTHETIC_SECRET} to connect.`;
    mockExtractArchitecture.mockResolvedValue({
      elements: [{ elementType: 'service', elementKey: 'checkout', title: 'Checkout', summary: 'Handles checkout.' }],
      relationships: [],
    });

    const objectStore = { get: jest.fn(async () => ({ bytes: Buffer.from(rawText, 'utf-8'), contentType: 'text/markdown' })) } as unknown as ObjectStore;
    const store = makeStore();
    const bus = { subscribeDurable: jest.fn() } as unknown as EventBus;

    const service = new ArchitectureIngestConsumerService(bus, objectStore, store, makeConfig());
    await (service as unknown as { ingest: (tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null }) => Promise<void> }).ingest(
      'tenant-1',
      { id: 'src-1', objectKey: 'tenants/tenant-1/architecture/src-1/abc.md', contentType: 'text/markdown', supersedesSourceId: null },
    );

    expect(store.markProcessed).toHaveBeenCalledTimes(1);
    const [, , redactedText] = (store.markProcessed as jest.Mock).mock.calls[0] as [string, string, string, number];
    expect(redactedText).not.toContain(SYNTHETIC_SECRET);
    expect(redactedText).toContain(REDACTION_MARKER);
    expect(store.markFailed).not.toHaveBeenCalled();
    // Documented as observed, not asserted as a requirement here: the shipped
    // ordering (`architecture-ingest-consumer.service.ts`) runs the LLM
    // extraction call over the RAW text and redacts only what gets PERSISTED
    // afterward — research.md R3's guarantee is "redacted before anything
    // derived from this text is STORED", not "before the model call". This
    // test's own scope is that persisted boundary; the extraction call
    // receiving unredacted text is the already-reviewed, already-shipped
    // design (whatever runs the configured model — Ollama locally, Bedrock in
    // AWS — sees the raw document), not something this pass changes.
    const extractionArgs = mockExtractArchitecture.mock.calls[0][1] as { text: string };
    expect(extractionArgs.text).toContain(SYNTHETIC_SECRET);
  });

  it('redacts the extraction JSON itself on the image path, where there is no raw text to redact', async () => {
    // For an image (or image-only PDF) the consumer's own `rawText` is `''`
    // (it never OCRs locally) — `textForRedaction` then falls back to
    // `JSON.stringify(extraction)`. A vision model that echoes a
    // secret-shaped string back into a structured field must still have it
    // redacted before `redactedText` is persisted; this exercises that
    // fallback branch specifically, distinct from the rawText path above.
    mockExtractArchitecture.mockResolvedValue({
      elements: [{ elementType: 'service', elementKey: 'checkout', title: 'Checkout', summary: `Connects using ${SYNTHETIC_SECRET}` }],
      relationships: [],
    });
    const objectStore = { get: jest.fn(async () => ({ bytes: Buffer.from('fake-png-bytes'), contentType: 'image/png' })) } as unknown as ObjectStore;
    const store = makeStore();
    const bus = { subscribeDurable: jest.fn() } as unknown as EventBus;

    const service = new ArchitectureIngestConsumerService(bus, objectStore, store, makeConfig());
    await (service as unknown as { ingest: (tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null }) => Promise<void> }).ingest(
      'tenant-1',
      { id: 'src-3', objectKey: 'tenants/tenant-1/architecture/src-3/abc.png', contentType: 'image/png', supersedesSourceId: null },
    );

    expect(store.markProcessed).toHaveBeenCalledTimes(1);
    const [, , redactedText] = (store.markProcessed as jest.Mock).mock.calls[0] as [string, string, string, number];
    expect(redactedText).not.toContain(SYNTHETIC_SECRET);
    expect(redactedText).toContain(REDACTION_MARKER);
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  // T027's "blank file → processed_empty" case, as a unit test: the HTTP-only
  // integration app (architecture-map.integration-spec.ts) cannot exercise
  // this branch at all — it lives entirely inside `ingest()`, which only ever
  // runs inside `WorkerAppModule` (this file's own header comment) — so this
  // is covered here the same way T026 is, rather than left untested.
  it('a document with no extractable architecture content is reported processed_empty, not silently dropped', async () => {
    mockExtractArchitecture.mockResolvedValue({ elements: [], relationships: [] });
    const objectStore = { get: jest.fn(async () => ({ bytes: Buffer.from('# Just a heading, nothing else.', 'utf-8'), contentType: 'text/markdown' })) } as unknown as ObjectStore;
    const store = makeStore();
    const bus = { subscribeDurable: jest.fn() } as unknown as EventBus;

    const service = new ArchitectureIngestConsumerService(bus, objectStore, store, makeConfig());
    await (service as unknown as { ingest: (tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null }) => Promise<void> }).ingest(
      'tenant-1',
      { id: 'src-4', objectKey: 'tenants/tenant-1/architecture/src-4/abc.md', contentType: 'text/markdown', supersedesSourceId: null },
    );

    expect(store.markProcessedEmpty).toHaveBeenCalledTimes(1);
    expect(store.markProcessed).not.toHaveBeenCalled();
    expect(store.markFailed).not.toHaveBeenCalled();
  });
});
