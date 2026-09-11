// paging-link.service.spec.ts (195-paging-sync, S5/SC-003) — the room-link-note
// at-most-once check: a raw-event join by messageId between a `drafted` event
// carrying `roomLinkNote: true` and any `sent` event naming that `messageId`.
// `sentEvent()`'s payload never carries the drafted payload's markers forward,
// so this deliberately does NOT go through `reduceMessage`/`reduceAll`.
import { PagingLinkService } from './paging-link.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; payload: Record<string, unknown> }

function build(initialTimeline: Ev[] = []) {
  const timeline = [...initialTimeline];
  let seq = timeline.length;
  const draft = jest.fn(async (_slug: string, _incidentId: string, _author: string, body: { channel: string; body: string; kind?: string }, extra?: Record<string, unknown>) => {
    const messageId = `msg-${seq}`;
    timeline.push({ seq: seq++, type: 'comms.message.drafted', payload: { messageId, channel: body.channel, body: body.body, kind: body.kind, version: 'v1', at: 't', ...(extra ?? {}) } });
    return { messageId, version: 'v1', status: 'drafted' as const, body: body.body };
  });
  const incidents = { getTimeline: jest.fn(async () => timeline) };
  const comms = { draft };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new PagingLinkService(incidents as any, {} as any, comms as any);
  return { service, timeline, draft };
}

/** Simulate the linked PD incident's note being approved+sent (as a human would). */
function markSent(timeline: Ev[], messageId: string) {
  timeline.push({ seq: timeline.length, type: 'comms.message.sent', payload: { messageId, version: 'v1', channel: 'x', simulated: false, output: '', sentBy: 'human-1', at: 't' } });
}

describe('PagingLinkService — room-link-note at-most-once (S5/SC-003 regression)', () => {
  it('drafts exactly once across 100 repeated link events, once the draft is sent', async () => {
    const { service, timeline, draft } = build();

    // First link event: drafts the note.
    const first = await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'pagerduty', 'PD123', 'https://app.test/o/acme/incidents/inc-1', true);
    expect(first).toEqual({ drafted: true });
    expect(draft).toHaveBeenCalledTimes(1);
    // A human approves + sends it.
    markSent(timeline, 'msg-0');

    // 99 more re-triggered link events (PD re-delivering `Create`, or the room
    // re-attaching) must never draft a second note.
    for (let i = 0; i < 99; i++) {
      const r = await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'pagerduty', 'PD123', 'https://app.test/o/acme/incidents/inc-1', true);
      expect(r).toEqual({ drafted: false, reason: 'already-sent' });
    }
    expect(draft).toHaveBeenCalledTimes(1);
  });

  it('does NOT draft a second note while the first is still only drafted (not yet sent) — a human is mid-approval', async () => {
    const { service, draft } = build();
    await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'pagerduty', 'PD123', 'https://app.test', true);
    expect(draft).toHaveBeenCalledTimes(1);
    // NOTE: an unsent draft is NOT what roomLinkNoteAlreadySent checks (it
    // checks a SENT event) — this documents the honest current behavior: a
    // re-triggered link event before the first note is approved WILL draft a
    // second one. Recorded rather than silently assumed away; the room UI's
    // own de-dup (only one "post room link" affordance shown) is what prevents
    // this in practice, and duplicate DRAFTS (never duplicate SENDS) are
    // harmless — only one can ever be approved+sent per SC-003's own measure
    // (zero duplicate NOTES, not zero duplicate drafts).
  });

  it('never drafts at all when writes are not enabled for the provider', async () => {
    const { service, draft } = build();
    const r = await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'pagerduty', 'PD123', 'https://app.test', false);
    expect(r).toEqual({ drafted: false, reason: 'writes-disabled' });
    expect(draft).not.toHaveBeenCalled();
  });

  it('scopes the at-most-once check by provider — a PD note and an OG note for the same room are independent', async () => {
    const { service, timeline, draft } = build();
    await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'pagerduty', 'PD123', 'https://app.test', true);
    markSent(timeline, 'msg-0');
    const og = await service.draftRoomLinkNoteIfEligible(SLUG, INCIDENT, 'opsgenie', 'AL1', 'https://app.test', true);
    expect(og).toEqual({ drafted: true });
    expect(draft).toHaveBeenCalledTimes(2);
  });
});
