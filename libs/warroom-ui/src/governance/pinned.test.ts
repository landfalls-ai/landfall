// pinned.test.ts — feature 20260921-101054 (FR-016, T031): the pin fold.
import { pinnedEntries, pinnedText, projectPinned } from './pinned';
import type { IncidentEvent } from '../api/incidents';

const chat = (seq: number, text: string, name = 'Dana'): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId: 'u-dana',
  occurredAt: `2026-09-21T10:0${seq}:00.000Z`,
  payload: { text, displayName: name },
});
const pin = (seq: number, targetSeq: number, actorId: string, name: string, remove = false): IncidentEvent => ({
  seq,
  type: 'chat.reaction',
  actorId,
  occurredAt: `2026-09-21T10:${10 + seq}:00.000Z`,
  payload: { targetSeq, kind: 'pin', displayName: name, ...(remove ? { remove: true } : {}) },
});

describe('projectPinned / pinnedEntries', () => {
  it('turns a live pin into one entry naming the pinner and quoting the row', () => {
    const events = [chat(0, 'Origin rollback at 10:02 fixed it'), pin(1, 0, 'u-maya', 'Maya')];
    const pinned = projectPinned(events);
    expect(pinned).toHaveLength(1);
    expect(pinned[0]).toMatchObject({ targetSeq: 0, pinSeq: 1, pinnedBy: 'Maya', at: '2026-09-21T10:11:00.000Z' });
    const [entry] = pinnedEntries(events, '2026-09-21T11:00:00.000Z');
    expect(entry.kind).toBe('pin');
    expect(entry.key).toBe('pinned:0');
    expect(entry.seq).toBe(1);
    expect(entry.label).toBe('Maya pinned Dana’s message: “Origin rollback at 10:02 fixed it”');
  });

  it('an un-pin removes the entry; a second pinner keeps it', () => {
    const base = [chat(0, 'keep me'), pin(1, 0, 'u-maya', 'Maya')];
    expect(projectPinned([...base, pin(2, 0, 'u-maya', 'Maya', true)])).toHaveLength(0);
    const two = [...base, pin(2, 0, 'u-dana', 'Dana'), pin(3, 0, 'u-maya', 'Maya', true)];
    const pinned = projectPinned(two);
    expect(pinned).toHaveLength(1);
    expect(pinned[0].pinnedBy).toBe('Dana');
    expect(pinned[0].pinSeq).toBe(2);
  });

  it('a re-pin shows the LATEST live pinner, not the first (2026-09-21 review, non-blocking)', () => {
    // Maya pins first (seq 1), then Dana pins the same row again later (seq
    // 2) — neither un-pins, so both are "still live". The room should read
    // this as most-recently pinned by Dana, not stuck on Maya forever.
    const events = [chat(0, 'origin rollback fixed it'), pin(1, 0, 'u-maya', 'Maya'), pin(2, 0, 'u-dana', 'Dana')];
    const pinned = projectPinned(events);
    expect(pinned).toHaveLength(1);
    expect(pinned[0].pinnedBy).toBe('Dana');
    expect(pinned[0].pinSeq).toBe(2);
  });

  it('ignores a pin whose target is not on the timeline, and other reaction kinds', () => {
    expect(projectPinned([pin(1, 99, 'u-maya', 'Maya')])).toHaveLength(0);
    const onIt: IncidentEvent = { seq: 1, type: 'chat.reaction', actorId: 'u-maya', payload: { targetSeq: 0, kind: 'on_it' } };
    expect(projectPinned([chat(0, 'x'), onIt])).toHaveLength(0);
  });

  it('names Beacon for an agent row and shortens long text', () => {
    const finding: IncidentEvent = { seq: 0, type: 'agent.finding', payload: { text: 'a'.repeat(200) } };
    const [entry] = pinnedEntries([finding, pin(1, 0, 'u-maya', 'Maya')], '2026-09-21T11:00:00.000Z');
    expect(entry.label).toContain('Beacon’s message');
    expect(pinnedText(finding).length).toBe(120);
    expect(pinnedText(finding).endsWith('…')).toBe(true);
  });

  // BLOCKING 2 (2026-09-21 review): a pin on a `claim.staged` row the
  // admission gate has not yet let into shared context must not leak its raw
  // statement — the same gate `StagedPlaceholder` enforces in the main feed.
  describe('gating a pinned staged claim (BLOCKING 2)', () => {
    const staged: IncidentEvent = {
      seq: 0,
      type: 'claim.staged',
      payload: { statement: 'the origin pool is misconfigured', claimClass: 'causal', displayName: 'Diagnosis Agent' },
    };
    const events = [staged, pin(1, 0, 'u-maya', 'Maya')];

    it('an un-admitted staged claim renders a neutral placeholder, no raw text', () => {
      const pinned = projectPinned(events); // no admittedClaimSeqs given
      expect(pinned).toHaveLength(1);
      expect(pinned[0].gated).toBe(true);
      const [entry] = pinnedEntries(events, '2026-09-21T11:00:00.000Z');
      expect(entry.label).not.toContain('the origin pool is misconfigured');
      expect(entry.label).toContain('Maya pinned');
      expect(entry.label).toContain('gated finding');
    });

    it('once admitted, the same pin renders the real text', () => {
      const pinned = projectPinned(events, new Set([0]));
      expect(pinned[0].gated).toBe(false);
      const [entry] = pinnedEntries(events, '2026-09-21T11:00:00.000Z', new Set([0]));
      expect(entry.label).toContain('the origin pool is misconfigured');
    });

    it('a pin on an ordinary (non-claim.staged) row is never gated', () => {
      const ordinary = [chat(0, 'plain chat, never gated'), pin(1, 0, 'u-maya', 'Maya')];
      expect(projectPinned(ordinary)[0].gated).toBe(false);
    });
  });
});
