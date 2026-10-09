// noop-architecture-map-write.port.ts — 20260825-architecture-auto-mapping.
//
// The DEFAULT `ArchitectureMapWritePort` binding until the sibling `20260825-architecture-map`
// feature ships its real implementation (research R7 — that feature has not itself been
// planned yet, per spec.md's banner). Without SOME provider bound to
// `ARCHITECTURE_MAP_WRITE_PORT`, the whole application's DI graph fails to boot — this feature
// cannot ship leaving that token unbound in production, even though its actual behavior
// (persisting derived architecture content) is genuinely not implementable until the sibling
// exists.
//
// Every call is logged at debug level and returns `{ written: false }` (never `conflict:
// true` — that would misrepresent "no real port exists yet" as "a human correction exists",
// which is a different, meaningful signal this stub must not fabricate). This lets a mapping
// pass run its full read/score/audit lifecycle safely today (real Observation rows, real
// provider budgets, real audit trail) while genuinely writing nothing anywhere — an honest,
// forward-compatible interim state. Swap this binding for the sibling feature's real
// implementation in `architecture.module.ts` once it ships; nothing else in this feature
// needs to change.
import { Injectable, Logger } from '@nestjs/common';
import type {
  ArchitectureMapWritePort,
  MarkNotObservedInput,
  UpsertDerivedInput,
  UpsertDerivedResult,
} from './architecture-map-write.port';

@Injectable()
export class NoopArchitectureMapWritePort implements ArchitectureMapWritePort {
  private readonly logger = new Logger(NoopArchitectureMapWritePort.name);
  private warned = false;

  async upsertDerived(input: UpsertDerivedInput): Promise<UpsertDerivedResult> {
    this.warnOnce();
    this.logger.debug(`upsertDerived no-op (sibling architecture-map feature not yet available): ${input.subjectKey}`);
    return { written: false };
  }

  async markNotObserved(input: MarkNotObservedInput): Promise<void> {
    this.warnOnce();
    this.logger.debug(`markNotObserved no-op (sibling architecture-map feature not yet available): ${input.subjectKey}`);
  }

  private warnOnce(): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      'ArchitectureMapWritePort has no real implementation yet (20260825-architecture-map has not shipped) — mapping passes run fully (real reads, real Observation/audit records) but write nothing to an Architecture Map. This is expected until that sibling feature ships.',
    );
  }
}
