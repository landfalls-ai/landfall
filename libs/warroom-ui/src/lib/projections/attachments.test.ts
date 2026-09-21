// attachments.test.ts — the client-side mirror of the context-frame fold
// (feature 20260921-101054, FR-022/FR-023). Same cases as the server's spec
// so the two readings cannot drift apart silently.
import type { IncidentEvent } from '../../api/incidents';
import { fallbackAttachmentLabel, projectAttachments } from './attachments';

function attached(seq: number, kind: string, ref: Record<string, unknown>, label = '', extra: Record<string, unknown> = {}): IncidentEvent {
  return { seq, type: 'context.attached', actorId: 'u-maya', payload: { kind, ref, label, displayName: 'Maya', ...extra } };
}
function detached(seq: number, attachedSeq: number): IncidentEvent {
  return { seq, type: 'context.detached', actorId: 'u-ria', payload: { attachedSeq } };
}

describe('projectAttachments', () => {
  it('returns every attached row minus the ones detached, oldest first, with who attached it', () => {
    const events: IncidentEvent[] = [
      attached(3, 'component', { elementId: 'el-1' }, 'checkout-api'),
      attached(1, 'repo', { owner: 'acme', repo: 'shop' }, 'acme/shop'),
      detached(4, 1),
      { seq: 2, type: 'chat.message', payload: { text: 'hi' } },
    ];
    const out = projectAttachments(events);
    expect(out.map((a) => a.seq)).toEqual([3]);
    expect(out[0]).toMatchObject({ kind: 'component', label: 'checkout-api', ref: { elementId: 'el-1' }, by: { humanActorId: 'u-maya', displayName: 'Maya' } });
  });

  it('keeps only the newest time window', () => {
    const events: IncidentEvent[] = [
      attached(1, 'window', { since: '2026-09-21T10:00:00Z', until: '2026-09-21T12:00:00Z' }, 'last 2 h'),
      attached(2, 'window', { since: '2026-09-21T11:30:00Z', until: '2026-09-21T12:00:00Z' }, 'last 30 min'),
      attached(3, 'source', { source: 'datadog' }, 'Datadog'),
    ];
    expect(projectAttachments(events).map((a) => [a.seq, a.kind])).toEqual([
      [2, 'window'],
      [3, 'source'],
    ]);
  });

  it('skips rows with an unknown kind, no seq or no actor, and carries stale through', () => {
    const events: IncidentEvent[] = [
      attached(1, 'bogus', {}),
      { type: 'context.attached', payload: { kind: 'repo', ref: {} } },
      { seq: 2, type: 'context.attached', payload: { kind: 'repo', ref: { owner: 'a', repo: 'b' } } },
      attached(3, 'component', { elementId: 'gone' }, 'old-svc', { stale: true }),
    ];
    const out = projectAttachments(events);
    expect(out).toHaveLength(1);
    expect(out[0].stale).toBe(true);
  });

  it('falls back to the payload humanActorId when the row has no actorId', () => {
    const out = projectAttachments([{ seq: 1, type: 'context.attached', payload: { kind: 'artifact', ref: { artifactId: 'art-1' }, humanActorId: 'u-x' } }]);
    expect(out[0].by).toEqual({ humanActorId: 'u-x' });
  });
});

describe('fallbackAttachmentLabel', () => {
  it('names each kind from its ref', () => {
    expect(fallbackAttachmentLabel({ kind: 'repo', ref: { owner: 'acme', repo: 'shop' } })).toBe('acme/shop');
    expect(fallbackAttachmentLabel({ kind: 'source', ref: { source: 'datadog', connection: 'prod' } })).toBe('datadog (prod)');
    expect(fallbackAttachmentLabel({ kind: 'window', ref: { since: 'a', until: 'b' } })).toBe('a → b');
    expect(fallbackAttachmentLabel({ kind: 'past_incident', ref: {} })).toBe('past incident');
  });
});
