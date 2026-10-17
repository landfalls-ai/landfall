// business-ingest.spec.ts — specs/20261017-business-process-impact, US2: a business document becomes
// processes and links in the architecture map. Offline, like redaction.spec.ts: the diagnosis engine is
// module-mocked and the store is a hand-built fake. The pure planning (text check, dropped links) is
// covered in libs/architecture-map/test/business-extraction.spec.ts; this proves the consumer applies the
// plan, honors the flag, and never lets a document create a technical element.
import { ArchitectureIngestConsumerService } from '../architecture-ingest-consumer.service';
import type { PostgresArchitectureMapStore } from '../postgres-architecture-map-store';
import type { ObjectStore } from '../../object-store/object-store.port';
import type { AppConfigService } from '@landfall/config';
import type { EventBus } from '@landfall/events';

const mockExtractBusinessProcesses = jest.fn();
const mockExtractArchitecture = jest.fn();
jest.mock('../../diagnosis/esm-loader', () => ({
  loadDiagnosisEngine: jest.fn(async () => ({
    buildModel: () => ({}),
    extractArchitecture: mockExtractArchitecture,
    extractBusinessProcesses: mockExtractBusinessProcesses,
  })),
}));

const config = { modelProvider: { name: 'ollama', ollama: { modelId: 'test-model', baseUrl: 'http://localhost:11434' } } } as unknown as AppConfigService;
const DOC = '# Business processes\n\nCheckout lets customers pay. It depends on payments-api. Recovery target 30 minutes.\nPayroll run depends on hr-sync.';

function makeStore(active: Array<{ id: string; elementKey: string; title: string; status: string; elementType: string }> = []) {
  return {
    markProcessing: jest.fn(async () => undefined),
    markProcessed: jest.fn(async () => undefined),
    markProcessedEmpty: jest.fn(async () => undefined),
    markFailed: jest.fn(async () => undefined),
    listActiveElements: jest.fn(async () => active),
    upsertElement: jest.fn(async (_t: string, c: { elementKey: string }) => ({ element: { id: `el-${c.elementKey}`, elementKey: c.elementKey, humanCorrected: false } })),
    upsertRelationship: jest.fn(async (_t: string, c: { fromElementId: string; toElementId: string }) => ({ relationship: { id: 'rel', relationshipKey: `${c.fromElementId}::${c.toElementId}` } })),
    setProcessProfile: jest.fn(async () => undefined),
    applyDeletionPass: jest.fn(async () => undefined),
  };
}

type Ingest = (tenantId: string, source: { id: string; objectKey: string | null; contentType: string | null; supersedesSourceId: string | null; domain?: string }) => Promise<void>;
async function run(store: ReturnType<typeof makeStore>, source: Partial<Parameters<Ingest>[1]> = {}, text = DOC) {
  const objectStore = { get: jest.fn(async () => ({ bytes: Buffer.from(text, 'utf-8'), contentType: 'text/markdown' })) } as unknown as ObjectStore;
  const service = new ArchitectureIngestConsumerService({ subscribeDurable: jest.fn() } as unknown as EventBus, objectStore, store as unknown as PostgresArchitectureMapStore, config);
  await (service as unknown as { ingest: Ingest }).ingest('tenant-1', { id: 'src-b', objectKey: 'k', contentType: 'text/markdown', supersedesSourceId: null, domain: 'business', ...source });
}

describe('ArchitectureIngestConsumerService: business documents', () => {
  const prior = process.env.BUSINESS_IMPACT_ENABLED;
  beforeEach(() => {
    mockExtractBusinessProcesses.mockReset();
    mockExtractArchitecture.mockReset();
    process.env.BUSINESS_IMPACT_ENABLED = 'true';
  });
  afterAll(() => {
    if (prior === undefined) delete process.env.BUSINESS_IMPACT_ENABLED;
    else process.env.BUSINESS_IMPACT_ENABLED = prior;
  });

  it('creates established processes with their profile and links them to existing elements only', async () => {
    mockExtractBusinessProcesses.mockResolvedValue({
      processes: [
        { title: 'Checkout', summary: 'Customers pay', criticalityTier: 1, rtoMinutes: 30, dependsOn: ['payments-api'] },
        { title: 'Payroll run', dependsOn: ['hr-sync'] },
      ],
    });
    const store = makeStore([{ id: 'e-pay', elementKey: 'payments-api', title: 'payments-api', status: 'active', elementType: 'service' }]);
    await run(store);

    expect(mockExtractArchitecture).not.toHaveBeenCalled();
    const made = store.upsertElement.mock.calls.map((c) => c[1] as { elementType: string; elementKey: string; confidence: string });
    expect(made.map((m) => [m.elementType, m.elementKey, m.confidence])).toEqual([
      ['business_process', 'checkout', 'established'],
      ['business_process', 'payroll run', 'established'],
    ]);
    // Only Checkout carries a profile; the document gave Payroll run none.
    expect(store.setProcessProfile).toHaveBeenCalledTimes(1);
    expect(store.setProcessProfile).toHaveBeenCalledWith('tenant-1', 'el-checkout', expect.objectContaining({ criticalityTier: 1, rtoMinutes: 30 }), 'system:extraction:src-b');
    // payments-api exists, so it is linked; hr-sync does not exist, so no technical element is invented for it.
    expect(store.upsertRelationship).toHaveBeenCalledTimes(1);
    expect(store.upsertRelationship.mock.calls[0][1]).toMatchObject({ fromElementId: 'el-checkout', toElementId: 'e-pay', relationshipType: 'depends_on', confidence: 'established' });
    expect(store.markProcessed).toHaveBeenCalledTimes(1);
    expect(store.markFailed).not.toHaveBeenCalled();
  });

  it('drops a process the model names that the document never states', async () => {
    mockExtractBusinessProcesses.mockResolvedValue({ processes: [{ title: 'Checkout' }, { title: 'Wire transfer approval' }] });
    const store = makeStore();
    await run(store);
    expect(store.upsertElement.mock.calls.map((c) => (c[1] as unknown as { title: string }).title)).toEqual(['Checkout']);
  });

  it('reports processed_empty when no process survives', async () => {
    mockExtractBusinessProcesses.mockResolvedValue({ processes: [{ title: 'Not in the document' }] });
    const store = makeStore();
    await run(store);
    expect(store.markProcessedEmpty).toHaveBeenCalledWith('tenant-1', 'src-b', 'no business processes could be extracted from this document');
    expect(store.upsertElement).not.toHaveBeenCalled();
  });

  it('does not overwrite the profile of a process a person has corrected', async () => {
    mockExtractBusinessProcesses.mockResolvedValue({ processes: [{ title: 'Checkout', rtoMinutes: 30 }] });
    const store = makeStore();
    store.upsertElement.mockResolvedValueOnce({ element: { id: 'el-checkout', elementKey: 'checkout', humanCorrected: true } });
    await run(store);
    expect(store.setProcessProfile).not.toHaveBeenCalled();
  });

  it('marks the source failed, without calling the model, while the feature is off', async () => {
    process.env.BUSINESS_IMPACT_ENABLED = 'false';
    const store = makeStore();
    await run(store);
    expect(mockExtractBusinessProcesses).not.toHaveBeenCalled();
    expect(store.markFailed).toHaveBeenCalledWith('tenant-1', 'src-b', 'business documents are not enabled for this deployment');
  });

  it('redacts a secret in the document before the text is persisted', async () => {
    mockExtractBusinessProcesses.mockResolvedValue({ processes: [{ title: 'Checkout' }] });
    const store = makeStore();
    await run(store, {}, `${DOC}\nThe key is AKIAABCDEFGHIJKLMNOP`);
    expect(store.markProcessed).toHaveBeenCalledTimes(1);
    const [, , redactedText] = (store.markProcessed as jest.Mock).mock.calls[0] as [string, string, string];
    expect(redactedText).not.toContain('AKIAABCDEFGHIJKLMNOP');
  });

  it('leaves the architecture path alone for a document in another domain', async () => {
    mockExtractArchitecture.mockResolvedValue({ elements: [], relationships: [] });
    const store = makeStore();
    await run(store, { domain: 'infrastructure' });
    expect(mockExtractBusinessProcesses).not.toHaveBeenCalled();
    expect(mockExtractArchitecture).toHaveBeenCalledTimes(1);
  });
});
