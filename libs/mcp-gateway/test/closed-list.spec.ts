// closed-list.spec.ts — the pure core of `list_closed_incidents` (feature 081,
// US1, T005). Exhaustive because this fold IS the correctness argument for
// close-time derivation (research D2): no database, no clock, every branch.
import {
  CLOSED_LIST_LIMIT,
  CLOSE_TIME_NOT_RECORDED,
  DEFAULT_CLOSED_WINDOW_DAYS,
  INVALID_DAYS_MESSAGE,
  INVALID_INCLUDE_ARCHIVED_MESSAGE,
  INVALID_RANGE_MESSAGE,
  INVALID_TOPIC_MESSAGE,
  INVALID_WINDOW_MIX_MESSAGE,
  MORE_BEYOND_BOUND_NOTE,
  NO_CLOSED_MESSAGE,
  buildClosedList,
  deriveClosures,
  parseClosedListArgs,
  parseTopicArg,
  type ClosedCandidateRow,
  type ClosureEvent,
} from '../src/closed-list';
import type { ClosedListRequest } from '../src/types';

const NOW = '2026-08-10T12:00:00.000Z';

function ev(over: Partial<ClosureEvent> & { incidentId: string }): ClosureEvent {
  return { occurredAt: '2026-08-01T10:00:00.000Z', status: 'closed', how: 'Rolled back.', ...over };
}

function row(over: Partial<ClosedCandidateRow> & { incidentId: string }): ClosedCandidateRow {
  return {
    displayId: `Acme ${over.incidentId.replace(/\D/g, '') || '1'}`,
    title: 'Checkout errors',
    lifecycle: 'closed',
    startedAt: '2026-08-01T08:00:00.000Z',
    ...over,
  };
}

function request(over: Partial<ClosedListRequest> = {}): ClosedListRequest {
  return {
    window: { days: DEFAULT_CLOSED_WINDOW_DAYS },
    fromMs: Date.parse(NOW) - DEFAULT_CLOSED_WINDOW_DAYS * 86_400_000,
    toMs: Date.parse(NOW),
    explicit: false,
    includeArchived: false,
    ...over,
  };
}

describe('parseClosedListArgs — the only producer of a ClosedListRequest', () => {
  it('defaults to the last 90 days, not explicit, archived excluded', () => {
    const r = parseClosedListArgs({}, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.request.window).toEqual({ days: DEFAULT_CLOSED_WINDOW_DAYS });
    expect(r.request.explicit).toBe(false);
    expect(r.request.includeArchived).toBe(false);
    expect(r.request.toMs).toBe(Date.parse(NOW));
    expect(r.request.fromMs).toBe(Date.parse(NOW) - 90 * 86_400_000);
  });

  it.each([0, 366, 1.5, '7', -1, NaN])('refuses days=%p with the fixed text', (days) => {
    const r = parseClosedListArgs({ days }, NOW);
    expect(r).toEqual({ ok: false, error: INVALID_DAYS_MESSAGE });
  });

  it('accepts a valid days window as explicit', () => {
    const r = parseClosedListArgs({ days: 7 }, NOW);
    expect(r.ok && r.request.explicit).toBe(true);
    expect(r.ok && r.request.fromMs).toBe(Date.parse(NOW) - 7 * 86_400_000);
  });

  it('accepts an explicit from/to range', () => {
    const r = parseClosedListArgs({ from: '2026-08-01T00:00:00Z', to: '2026-08-05T00:00:00Z' }, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.request.window).toEqual({ from: '2026-08-01T00:00:00Z', to: '2026-08-05T00:00:00Z' });
    expect(r.request.explicit).toBe(true);
  });

  it('fills a missing "to" with now, and a missing "from" with the epoch', () => {
    const from = parseClosedListArgs({ from: '2026-08-01T00:00:00Z' }, NOW);
    expect(from.ok && from.request.toMs).toBe(Date.parse(NOW));
    const to = parseClosedListArgs({ to: '2026-08-05T00:00:00Z' }, NOW);
    expect(to.ok && to.request.fromMs).toBe(0);
  });

  it('refuses from after to, and unparseable timestamps, with one fixed text', () => {
    expect(parseClosedListArgs({ from: '2026-08-05T00:00:00Z', to: '2026-08-01T00:00:00Z' }, NOW))
      .toEqual({ ok: false, error: INVALID_RANGE_MESSAGE });
    expect(parseClosedListArgs({ from: 'not-a-date' }, NOW)).toEqual({ ok: false, error: INVALID_RANGE_MESSAGE });
    expect(parseClosedListArgs({ to: 42 }, NOW)).toEqual({ ok: false, error: INVALID_RANGE_MESSAGE });
  });

  it('refuses mixing days with an explicit range', () => {
    expect(parseClosedListArgs({ days: 7, from: '2026-08-01T00:00:00Z' }, NOW))
      .toEqual({ ok: false, error: INVALID_WINDOW_MIX_MESSAGE });
  });

  it('refuses a non-boolean includeArchived', () => {
    expect(parseClosedListArgs({ includeArchived: 'yes' }, NOW))
      .toEqual({ ok: false, error: INVALID_INCLUDE_ARCHIVED_MESSAGE });
  });
});

describe('parseTopicArg', () => {
  it('trims and accepts a plain topic', () => {
    expect(parseTopicArg({ topic: '  payments-api  ' })).toEqual({ ok: true, topic: 'payments-api' });
  });

  it.each([undefined, '', 'a', 'x'.repeat(201), 42, null])('refuses %p with the fixed text', (topic) => {
    expect(parseTopicArg({ topic })).toEqual({ ok: false, error: INVALID_TOPIC_MESSAGE });
  });
});

describe('deriveClosures — close time folded from status.changed events', () => {
  it('picks the closing transition and carries its note', () => {
    const m = deriveClosures([ev({ incidentId: 'i1', how: 'CDN config reverted.' })]);
    expect(m.get('i1')).toEqual({
      closedAt: '2026-08-01T10:00:00.000Z',
      closureNote: 'CDN config reverted.',
    });
  });

  it('ignores non-closing transitions entirely', () => {
    const m = deriveClosures([
      ev({ incidentId: 'i1', status: 'open' }),
      ev({ incidentId: 'i1', status: 'investigating' }),
    ]);
    expect(m.size).toBe(0);
  });

  it('latest closing transition wins across close→reopen→close, in any arrival order', () => {
    const events = [
      ev({ incidentId: 'i1', occurredAt: '2026-08-03T10:00:00.000Z', status: 'closed', how: 'Second close.' }),
      ev({ incidentId: 'i1', occurredAt: '2026-08-01T10:00:00.000Z', status: 'resolved', how: 'First close.' }),
      ev({ incidentId: 'i1', occurredAt: '2026-08-02T10:00:00.000Z', status: 'open', how: 'Reopened.' }),
    ];
    for (const order of [events, [...events].reverse()]) {
      const m = deriveClosures(order);
      expect(m.get('i1')?.closedAt).toBe('2026-08-03T10:00:00.000Z');
      expect(m.get('i1')?.closureNote).toBe('Second close.');
    }
  });

  it('classifies archived as a closing transition (one classifier everywhere)', () => {
    const m = deriveClosures([ev({ incidentId: 'i1', status: 'archived', how: 'completed' })]);
    expect(m.get('i1')?.closureNote).toBe('completed');
  });

  it('skips events with no occurredAt and substitutes the fixed note for an empty how', () => {
    expect(deriveClosures([ev({ incidentId: 'i1', occurredAt: null })]).size).toBe(0);
    const m = deriveClosures([ev({ incidentId: 'i2', how: '' })]);
    expect(m.get('i2')?.closureNote).toBe('The incident was closed out in the war room.');
  });

  it('flattens a multi-line closure note to one bounded line', () => {
    const m = deriveClosures([ev({ incidentId: 'i1', how: 'line one\nline two   spaced' })]);
    expect(m.get('i1')?.closureNote).toBe('line one line two spaced');
  });
});

describe('buildClosedList — filter, order, bound', () => {
  const closure = (id: string, at: string) =>
    [id, { closedAt: at, closureNote: 'Rolled back.' }] as const;

  it('orders newest close first and never copies incidentId into the view', () => {
    const rows = [row({ incidentId: 'i1' }), row({ incidentId: 'i2' })];
    const closures = new Map([
      closure('i1', '2026-08-01T10:00:00.000Z'),
      closure('i2', '2026-08-03T10:00:00.000Z'),
    ]);
    const view = buildClosedList(rows, closures, request(), false);
    expect(view.incidents.map((i) => i.incident)).toEqual(['Acme 2', 'Acme 1']);
    for (const i of view.incidents) expect(Object.keys(i)).not.toContain('incidentId');
    expect(view.incidents[0].duration).toBe('2d 2h');
  });

  it('applies the window to the close time', () => {
    const rows = [row({ incidentId: 'i1' }), row({ incidentId: 'i2' })];
    const closures = new Map([
      closure('i1', '2026-08-09T10:00:00.000Z'),
      closure('i2', '2026-07-01T10:00:00.000Z'),
    ]);
    const req = request({ window: { days: 7 }, fromMs: Date.parse(NOW) - 7 * 86_400_000, explicit: true });
    const view = buildClosedList(rows, closures, req, false);
    expect(view.incidents.map((i) => i.incident)).toEqual(['Acme 1']);
  });

  it('includes an unrecorded close under the default window with the fixed note, last', () => {
    const rows = [row({ incidentId: 'i1' }), row({ incidentId: 'i2' })];
    const closures = new Map([closure('i2', '2026-08-03T10:00:00.000Z')]);
    const view = buildClosedList(rows, closures, request(), false);
    expect(view.incidents.map((i) => i.incident)).toEqual(['Acme 2', 'Acme 1']);
    const noClose = view.incidents[1];
    expect(noClose.closedAt).toBeUndefined();
    expect(noClose.duration).toBeUndefined();
    expect(noClose.closureNote).toBe(CLOSE_TIME_NOT_RECORDED);
  });

  it('excludes an unrecorded close from an EXPLICIT window — honesty over recall', () => {
    const rows = [row({ incidentId: 'i1' })];
    const view = buildClosedList(rows, new Map(), request({ explicit: true }), false);
    expect(view.incidents).toEqual([]);
    expect(view.note).toBe(NO_CLOSED_MESSAGE);
  });

  it('excludes archived by default and labels it when included (FR-004)', () => {
    const rows = [
      row({ incidentId: 'i1', lifecycle: 'archived' }),
      row({ incidentId: 'i2', lifecycle: 'closed' }),
    ];
    const closures = new Map([
      closure('i1', '2026-08-02T10:00:00.000Z'),
      closure('i2', '2026-08-03T10:00:00.000Z'),
    ]);
    const byDefault = buildClosedList(rows, closures, request(), false);
    expect(byDefault.incidents.map((i) => i.incident)).toEqual(['Acme 2']);
    const included = buildClosedList(rows, closures, request({ includeArchived: true }), false);
    expect(included.incidents.map((i) => [i.incident, i.lifecycle])).toEqual([
      ['Acme 2', 'closed'],
      ['Acme 1', 'archived'],
    ]);
  });

  it('bounds the response and says more exist (FR-003)', () => {
    const rows = Array.from({ length: CLOSED_LIST_LIMIT + 5 }, (_, k) =>
      row({ incidentId: `i${k + 1}`, displayId: `Acme ${k + 1}` }),
    );
    const closures = new Map(
      rows.map((r, k) => closure(r.incidentId, `2026-08-0${(k % 9) + 1}T10:00:00.000Z`)),
    );
    const view = buildClosedList(rows, closures, request(), false);
    expect(view.incidents).toHaveLength(CLOSED_LIST_LIMIT);
    expect(view.moreBeyondBound).toBe(true);
    expect(view.note).toBe(MORE_BEYOND_BOUND_NOTE);
  });

  it('reports more-beyond-bound when the reader over-fetch itself was truncated', () => {
    const rows = [row({ incidentId: 'i1' })];
    const closures = new Map([closure('i1', '2026-08-03T10:00:00.000Z')]);
    const view = buildClosedList(rows, closures, request(), true);
    expect(view.incidents).toHaveLength(1);
    expect(view.moreBeyondBound).toBe(true);
  });

  it('says "no closed incidents" explicitly on a true empty (FR-034 posture)', () => {
    const view = buildClosedList([], new Map(), request(), false);
    expect(view.incidents).toEqual([]);
    expect(view.note).toBe(NO_CLOSED_MESSAGE);
    expect(view.moreBeyondBound).toBeUndefined();
  });

  it('severity is carried when present and omitted when null', () => {
    const rows = [
      row({ incidentId: 'i1', severity: 'sev-1' }),
      row({ incidentId: 'i2', severity: null }),
    ];
    const closures = new Map([
      closure('i1', '2026-08-03T10:00:00.000Z'),
      closure('i2', '2026-08-02T10:00:00.000Z'),
    ]);
    const view = buildClosedList(rows, closures, request(), false);
    expect(view.incidents[0].severity).toBe('sev-1');
    expect('severity' in view.incidents[1]).toBe(false);
  });
});
