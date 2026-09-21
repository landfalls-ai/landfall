// attachments — the room's live context attachments (feature 20260921-101054,
// FR-022/FR-023, research R8, data-model "Projections"). Every
// `context.attached` minus every `context.detached { attachedSeq }` that
// names it, minus any earlier time window once a newer window is attached (a
// room has at most one live window).
//
// A local copy of `libs/context-frame/src/attachments.ts`'s
// `projectAttachments`, kept here on purpose for the reason `listening.ts`
// gives: this lib is browser-only and does not depend on
// `@landfall/context-frame`; the two folds must agree (the server's reading
// feeds every agent's brief, this one feeds the chips), so a row with an
// unknown kind, no seq or no actor is skipped in both rather than rendered.

import type { IncidentEvent } from '../../api/incidents';

export const CONTEXT_ATTACHED = 'context.attached';
export const CONTEXT_DETACHED = 'context.detached';

export const ATTACHMENT_KINDS = ['repo', 'component', 'source', 'window', 'artifact', 'past_incident'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

const KINDS: ReadonlySet<string> = new Set(ATTACHMENT_KINDS);

export interface AttachmentActor {
  humanActorId: string;
  displayName?: string;
}

export interface RoomAttachment {
  seq: number;
  kind: AttachmentKind;
  ref: Record<string, string>;
  label: string;
  by: AttachmentActor;
  /** The referent is gone (a deleted component); the chip stays, marked. */
  stale?: boolean;
}

function seqOf(e: IncidentEvent): number | undefined {
  return typeof e.seq === 'number' && Number.isFinite(e.seq) ? e.seq : undefined;
}

/** Who appended the row: the row's actor first, the payload's `humanActorId`
 * as the fallback; `displayName` is the server stamp for human-only types. */
function actorOf(e: IncidentEvent): AttachmentActor | undefined {
  const p = e.payload ?? {};
  const fromPayload = typeof p['humanActorId'] === 'string' ? p['humanActorId'] : undefined;
  const humanActorId = (typeof e.actorId === 'string' && e.actorId) || fromPayload;
  if (!humanActorId) return undefined;
  const displayName = typeof p['displayName'] === 'string' && p['displayName'] ? p['displayName'] : undefined;
  return displayName ? { humanActorId, displayName } : { humanActorId };
}

function refOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = String(v);
  }
  return out;
}

function attachmentOf(e: IncidentEvent): RoomAttachment | undefined {
  const seq = seqOf(e);
  if (seq === undefined) return undefined;
  const p = e.payload ?? {};
  const kind = p['kind'];
  if (typeof kind !== 'string' || !KINDS.has(kind)) return undefined;
  const by = actorOf(e);
  if (!by) return undefined;
  const label = typeof p['label'] === 'string' ? p['label'] : '';
  const out: RoomAttachment = { seq, kind: kind as AttachmentKind, ref: refOf(p['ref']), label, by };
  if (p['stale'] === true) out.stale = true;
  return out;
}

/** The room's live attachments, oldest first. */
export function projectAttachments(events: readonly IncidentEvent[]): RoomAttachment[] {
  const live = new Map<number, RoomAttachment>();
  const rows = [...events]
    .filter((e) => e.type === CONTEXT_ATTACHED || e.type === CONTEXT_DETACHED)
    .sort((a, b) => (seqOf(a) ?? 0) - (seqOf(b) ?? 0));
  for (const e of rows) {
    if (e.type === CONTEXT_ATTACHED) {
      const att = attachmentOf(e);
      if (!att) continue;
      if (att.kind === 'window') {
        for (const [seq, prior] of live) if (prior.kind === 'window') live.delete(seq);
      }
      live.set(att.seq, att);
    } else {
      const target = Number(e.payload?.['attachedSeq']);
      if (Number.isFinite(target)) live.delete(target);
    }
  }
  return [...live.values()].sort((a, b) => a.seq - b.seq);
}

/** A short label for an attachment whose `label` the server left empty. */
export function fallbackAttachmentLabel(a: Pick<RoomAttachment, 'kind' | 'ref'>): string {
  const r = a.ref;
  switch (a.kind) {
    case 'repo':
      return r['owner'] && r['repo'] ? `${r['owner']}/${r['repo']}` : 'repository';
    case 'component':
      return r['elementId'] ? `component ${r['elementId'].slice(0, 8)}` : 'component';
    case 'source':
      return r['source'] ? `${r['source']}${r['connection'] ? ` (${r['connection']})` : ''}` : 'source';
    case 'window':
      return r['since'] && r['until'] ? `${r['since']} → ${r['until']}` : 'time window';
    case 'artifact':
      return r['artifactId'] ? `artifact ${r['artifactId'].slice(0, 8)}` : 'artifact';
    case 'past_incident':
      return r['incidentId'] ? `incident ${r['incidentId'].slice(0, 8)}` : 'past incident';
  }
}
