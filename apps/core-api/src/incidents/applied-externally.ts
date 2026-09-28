// applied-externally.ts — what the append route checks before it records that
// a person applied a suggestion outside Landfall (suggest-only remediation,
// 2026-09-28). Pure, so it is unit-testable without a database: the service
// reads the ONE event at `sourceSeq` and hands it here.
//
// Before this, `remediation.applied-externally` was accepted with any
// `sourceSeq` at all. The web and Edge rooms only ever offered the control on
// a suggestion, but the postmortem ledger and the suggestions list both key
// the record by that seq, so a record naming a finding, a chat message or a
// seq that does not exist would have read as "applied" against nothing.
import { BadRequestException } from '@nestjs/common';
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
 */
export function checkAppliedExternallySource(dto: AppendEvent, source: TimelineEvent | undefined): AppendEvent {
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
  if (remediationId && claimed === undefined) {
    return { ...dto, payload: { ...payload, remediationId } };
  }
  return dto;
}
