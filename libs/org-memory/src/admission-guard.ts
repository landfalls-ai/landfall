// admission-guard.ts — the port's shared admission guard (pluggable-core T071,
// contracts/plugin-contract.md §6, contracts/phase-2-ports.md).
//
// `applyWrite` is the only path an extracted claim takes into memory, and
// every `MemoryWrite` kind carries the `sourceClaimRef` it rests on (the two
// learning kinds, corroborate and supersede, included). This
// wrapper asks the caller-supplied `isAdmitted` about that ref BEFORE the
// underlying store is touched and rejects with `MemoryAdmissionError` when
// the answer is no — so no backend (Postgres, Zep, in-memory) can ever be
// handed an unadmitted claim, whatever its own extraction does. The
// extraction service supplies `isAdmitted` from the same admission projection
// it already filters candidates by, so with every claim admitted behaviour is
// byte-identical to before.
//
// Every other method passes straight through: a manual admin entry has no
// source claim (that path is audited, not admitted), and reads are reads.
import { MemoryAdmissionError, type MemoryCapabilities, type MemoryStore } from './ports';
import type { SourceClaimRef } from './types';

export type IsAdmitted = (tenantId: string, ref: SourceClaimRef) => Promise<boolean> | boolean;

class AdmissionGuardedStore implements MemoryStore {
  constructor(
    private readonly inner: MemoryStore,
    private readonly isAdmitted: IsAdmitted,
  ) {}

  get name(): string {
    return this.inner.name;
  }
  capabilities(): MemoryCapabilities {
    return this.inner.capabilities();
  }

  async applyWrite(...args: Parameters<MemoryStore['applyWrite']>): Promise<void> {
    const [tenantId, write] = args;
    if (!(await this.isAdmitted(tenantId, write.sourceClaimRef))) throw new MemoryAdmissionError(write.sourceClaimRef);
    return this.inner.applyWrite(...args);
  }

  listExistingForExtraction(...args: Parameters<MemoryStore['listExistingForExtraction']>): ReturnType<MemoryStore['listExistingForExtraction']> {
    return this.inner.listExistingForExtraction(...args);
  }
  listActiveSourceClaimRefs(...args: Parameters<MemoryStore['listActiveSourceClaimRefs']>): ReturnType<MemoryStore['listActiveSourceClaimRefs']> {
    return this.inner.listActiveSourceClaimRefs(...args);
  }
  listAll(...args: Parameters<MemoryStore['listAll']>): ReturnType<MemoryStore['listAll']> {
    return this.inner.listAll(...args);
  }
  listVisible(...args: Parameters<MemoryStore['listVisible']>): ReturnType<MemoryStore['listVisible']> {
    return this.inner.listVisible(...args);
  }
  listActive(...args: Parameters<MemoryStore['listActive']>): ReturnType<MemoryStore['listActive']> {
    return this.inner.listActive(...args);
  }
  getById(...args: Parameters<MemoryStore['getById']>): ReturnType<MemoryStore['getById']> {
    return this.inner.getById(...args);
  }
  recordCitation(...args: Parameters<MemoryStore['recordCitation']>): ReturnType<MemoryStore['recordCitation']> {
    return this.inner.recordCitation(...args);
  }
  listCitations(...args: Parameters<MemoryStore['listCitations']>): ReturnType<MemoryStore['listCitations']> {
    return this.inner.listCitations(...args);
  }
  correct(...args: Parameters<MemoryStore['correct']>): ReturnType<MemoryStore['correct']> {
    return this.inner.correct(...args);
  }
  delete(...args: Parameters<MemoryStore['delete']>): ReturnType<MemoryStore['delete']> {
    return this.inner.delete(...args);
  }
  createManual(...args: Parameters<MemoryStore['createManual']>): ReturnType<MemoryStore['createManual']> {
    return this.inner.createManual(...args);
  }
  downgrade(...args: Parameters<MemoryStore['downgrade']>): ReturnType<MemoryStore['downgrade']> {
    return this.inner.downgrade(...args);
  }
  // specs/20261002-second-brain-learning-cycle. None of these admits a claim:
  // a link relates two entries that already passed `applyWrite`, a withdrawal
  // removes support, and the rest are reads or citation bookkeeping.
  link(...args: Parameters<MemoryStore['link']>): ReturnType<MemoryStore['link']> {
    return this.inner.link(...args);
  }
  listLinks(...args: Parameters<MemoryStore['listLinks']>): ReturnType<MemoryStore['listLinks']> {
    return this.inner.listLinks(...args);
  }
  listEvents(...args: Parameters<MemoryStore['listEvents']>): ReturnType<MemoryStore['listEvents']> {
    return this.inner.listEvents(...args);
  }
  withdrawEvidence(...args: Parameters<MemoryStore['withdrawEvidence']>): ReturnType<MemoryStore['withdrawEvidence']> {
    return this.inner.withdrawEvidence(...args);
  }
  reinstate(...args: Parameters<MemoryStore['reinstate']>): ReturnType<MemoryStore['reinstate']> {
    return this.inner.reinstate(...args);
  }
  recordCitationOutcome(...args: Parameters<MemoryStore['recordCitationOutcome']>): ReturnType<MemoryStore['recordCitationOutcome']> {
    return this.inner.recordCitationOutcome(...args);
  }
  findCitations(...args: Parameters<MemoryStore['findCitations']>): ReturnType<MemoryStore['findCitations']> {
    return this.inner.findCitations(...args);
  }
}

/**
 * A `MemoryStore` whose `applyWrite` rejects any write whose `sourceClaimRef`
 * `isAdmitted` does not vouch for, before the wrapped store is touched.
 */
export function withAdmissionGuard(store: MemoryStore, isAdmitted: IsAdmitted): MemoryStore {
  return new AdmissionGuardedStore(store, isAdmitted);
}
