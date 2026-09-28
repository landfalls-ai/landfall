// applied-externally.ts — what the append route checks before it records that
// a person applied a suggestion outside Landfall (suggest-only remediation,
// 2026-09-28). Pure, so it is unit-testable without a database: the service
// reads the suggestion events from `sourceSeq` on (one targeted read) and
// hands the one at `sourceSeq`, and any after it, here.
//
// Before this, `remediation.applied-externally` was accepted with any
// `sourceSeq` at all. The web and Edge rooms only ever offered the control on
// a suggestion, but the postmortem ledger and the suggestions list both key
// the record by that seq, so a record naming a finding, a chat message or a
// seq that does not exist would have read as "applied" against nothing.
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  isSuggestionEventType,
  type AppendEvent,
  type TimelineEvent,
} from '@landfall/contracts';

/** A Beacon lane with nothing evidence-backed in it (the dual-track `none`
 * proposal). There is nothing to apply, so nothing to record. */
function isNoAction(p: Record<string, unknown>): boolean {
  return p.insufficientEvidence === true || p.kind === 'none' || p.dryRunPreview === '(no action)';
}

/** Whether a later `remediation.proposed` carries the same `remediationId`,
 * which makes it the current version of that suggestion instead of `source`. */
function isReplaced(source: TimelineEvent, remediationId: string, later: readonly TimelineEvent[]): boolean {
  const after = source.seq ?? -1;
  return later.some(
    (e) =>
      e.type === 'remediation.proposed' &&
      (e.seq ?? -1) > after &&
      (e.payload as Record<string, unknown> | undefined)?.['remediationId'] === remediationId,
  );
}

/** The `sourceSeq` a record names, or `undefined` when the payload has none
 * (the payload schema already refused a malformed one with a 400). */
export function appliedSourceSeq(payload: Record<string, unknown> | undefined): number | undefined {
  const v = payload?.['sourceSeq'];
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/**
 * Checks the record against the suggestion it names and returns the payload
 * to append. For one of Beacon's suggestions the `remediationId` is filled in
 * from the suggestion when the client left it out, so the remediation reducer
 * and the seq-keyed projections always agree on which suggestion was applied.
 *
 * `later` is every suggestion event after `sourceSeq`. Beacon keeps ONE
 * `remediationId` per lane for the whole incident and a re-proposal only bumps
 * its version, so everything that looks a record up by `remediationId` (the
 * remediation reducer, the Remediation widget, the manager brief, the
 * postmortem ledger) reads it as applying the lane's CURRENT suggestion. A
 * record naming a version a later `remediation.proposed` with the same id has
 * replaced would therefore mark the wrong suggestion applied, so it is
 * refused (409: the suggestion changed under the person; the room offers the
 * control on the current one only).
 */
export function checkAppliedExternallySource(
  dto: AppendEvent,
  source: TimelineEvent | undefined,
  later: readonly TimelineEvent[] = [],
): AppendEvent {
  if (!source || !isSuggestionEventType(source.type)) {
    throw new BadRequestException('sourceSeq does not name a suggestion in this incident');
  }
  const payload = (dto.payload ?? {}) as Record<string, unknown>;
  const sp = (source.payload ?? {}) as Record<string, unknown>;
  const claimed = payload['remediationId'];

  if (source.type === 'edge.action.proposed') {
    // An agent's suggestion is keyed by its seq alone; it never had an id.
    if (claimed !== undefined) {
      throw new BadRequestException('remediationId does not match the suggestion at sourceSeq');
    }
    return dto;
  }

  if (isNoAction(sp)) {
    throw new BadRequestException('that suggestion has nothing to apply');
  }
  const remediationId = typeof sp['remediationId'] === 'string' && sp['remediationId'] ? sp['remediationId'] : undefined;
  if (claimed !== undefined && claimed !== remediationId) {
    throw new BadRequestException('remediationId does not match the suggestion at sourceSeq');
  }
  if (remediationId && isReplaced(source, remediationId, later)) {
    throw new ConflictException('that suggestion was replaced by a newer one; record the current suggestion instead');
  }
  if (remediationId && claimed === undefined) {
    return { ...dto, payload: { ...payload, remediationId } };
  }
  return dto;
}
