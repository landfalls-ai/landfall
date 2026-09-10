// fake-architecture-map-write-port.ts — 20260825-architecture-auto-mapping (T006).
//
// In-memory ArchitectureMapWritePort for this feature's own tests, standing in for the
// sibling `20260825-architecture-map` feature's real implementation (which does not exist yet
// — research R7). Records every call for assertions; supports scripting a `conflict: true`
// response for a given subjectKey, so tests can exercise the human-correction-wins behavior
// (FR-011/FR-012) this feature relies on without a real correction UI.
import type {
  ArchitectureMapWritePort,
  MarkNotObservedInput,
  UpsertDerivedInput,
  UpsertDerivedResult,
} from '../architecture-map-write.port';

interface StoredSubject {
  input: UpsertDerivedInput;
  /** All attestations ever attached, in call order — the append-not-replace contract. */
  attestations: UpsertDerivedInput['attestations'];
}

export class FakeArchitectureMapWritePort implements ArchitectureMapWritePort {
  readonly upsertCalls: UpsertDerivedInput[] = [];
  readonly markNotObservedCalls: MarkNotObservedInput[] = [];
  private readonly bySubjectKey = new Map<string, StoredSubject>();
  private readonly conflictedSubjectKeys = new Set<string>();

  /** Test setup: make the next (and every subsequent) upsertDerived for this subjectKey
   * behave as if a human correction exists — returns `{ written: false, conflict: true }`. */
  scriptConflict(subjectKey: string): void {
    this.conflictedSubjectKeys.add(subjectKey);
  }

  async upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult> {
    this.upsertCalls.push(input);
    if (this.conflictedSubjectKeys.has(input.subjectKey)) {
      return { written: false, conflict: true };
    }
    const existing = this.bySubjectKey.get(input.subjectKey);
    if (existing) {
      // Revise in place (FR-015): same subjectKey, attestations APPEND (contract requirement).
      existing.input = input;
      existing.attestations = [...existing.attestations, ...input.attestations];
    } else {
      this.bySubjectKey.set(input.subjectKey, { input, attestations: [...input.attestations] });
    }
    return { written: true };
  }

  async markNotObserved(input: MarkNotObservedInput): Promise<void> {
    this.markNotObservedCalls.push(input);
  }

  /** Test assertion helper: the current, revised-in-place state for a subject, or undefined. */
  get(subjectKey: string): StoredSubject | undefined {
    return this.bySubjectKey.get(subjectKey);
  }

  /** Test assertion helper: how many DISTINCT subjects were ever written (never double-counts
   * a revise-in-place — the whole point of FR-015). */
  get distinctSubjectCount(): number {
    return this.bySubjectKey.size;
  }
}
