// room.spec.ts — the pure fold behind `get_room` (specs/20261008-150000-edge-components FR-10).
import { buildRoomView, clipRoomText, ROOM_CLAIMS_MAX, ROOM_PEOPLE_MAX, ROOM_TIMELINE_MAX, type RoomInput } from '../src/room';
import type { ClassifiedClaim, ContextEvent } from '../src/types';
import { COVERAGE } from './fixtures';

function ev(seq: number, who: string, text: string, type = 'edge.finding', extra: Partial<ContextEvent> = {}): ContextEvent {
  return { seq, type, who, kind: 'member', text, at: `2026-10-08T15:${String(seq).padStart(2, '0')}:00.000Z`, ...extra };
}

function claimed(seq: number, statement: string, confidence: ClassifiedClaim['confidence']): ClassifiedClaim {
  return {
    seq,
    statement,
    claimClass: 'observation',
    confidence,
    basis: confidence === 'established' ? 'admitted-claim' : 'staged-claim',
    ...(confidence === 'established' ? {} : { whatWouldEstablishIt: 'A second responder corroborates it.' }),
  };
}

function input(over: Partial<RoomInput> = {}): RoomInput {
  return {
    incident: { displayId: 'Acme 168', number: 168, title: 'cloudfront-5xx-high' },
    lifecycle: 'ongoing',
    status: 'investigating',
    severity: 'SEV2',
    phase: 'hypothesis formed',
    focus: { text: 'web-edge', by: 'Carol' },
    startedAt: '2026-10-08T15:00:00.000Z',
    lastUpdated: '2026-10-08T15:40:00.000Z',
    now: '2026-10-08T15:42:00.000Z',
    claims: [],
    people: [],
    events: [],
    coverage: COVERAGE,
    ...over,
  };
}

describe('buildRoomView', () => {
  it('names the incident by its display id and carries the header facts', () => {
    const view = buildRoomView(input());
    expect(view).toMatchObject({
      incident: 'Acme 168',
      title: 'cloudfront-5xx-high',
      lifecycle: 'ongoing',
      status: 'investigating',
      severity: 'SEV2',
      phase: 'hypothesis formed',
      focus: { text: 'web-edge', by: 'Carol' },
      elapsed: '42m',
    });
  });

  it('leaves out status, severity and focus when none is on record, rather than inventing one', () => {
    const view = buildRoomView(input({ status: null, severity: null, focus: undefined }));
    expect(view).not.toHaveProperty('status');
    expect(view).not.toHaveProperty('severity');
    expect(view).not.toHaveProperty('focus');
  });

  it('splits claims into established and open by their classification, never by wording', () => {
    const view = buildRoomView(
      input({
        claims: [
          claimed(3, 'The deploy correlates with the rise.', 'established'),
          claimed(4, 'eu-west-1 explains the 6%.', 'working-theory'),
        ],
      }),
    );
    expect(view.established.map((c) => c.statement)).toEqual(['The deploy correlates with the rise.']);
    expect(view.open.map((c) => c.statement)).toEqual(['eu-west-1 explains the 6%.']);
    expect(view.open[0].whatWouldEstablishIt).toBe('A second responder corroborates it.');
  });

  it('keeps only the newest claims in each list', () => {
    const claims = Array.from({ length: ROOM_CLAIMS_MAX + 3 }, (_, i) => claimed(i, `claim ${i}`, 'established'));
    const view = buildRoomView(input({ claims }));
    expect(view.established).toHaveLength(ROOM_CLAIMS_MAX);
    expect(view.established[ROOM_CLAIMS_MAX - 1].statement).toBe(`claim ${ROOM_CLAIMS_MAX + 2}`);
  });

  it("gives each person their latest contribution, with its standing when it is a claim", () => {
    const view = buildRoomView(
      input({
        people: [{ name: 'Bob', kind: 'member', via: 'Claude Code', presence: 'here', doing: 'comparing 5xx by region' }],
        events: [
          ev(10, 'Bob', 'First look at the dashboards.'),
          ev(12, 'Bob', 'The 5xx rise starts at 15:45Z.', 'edge.finding', { confidence: 'working-theory', basis: 'staged-claim' }),
        ],
      }),
    );
    expect(view.people).toEqual([
      {
        name: 'Bob',
        kind: 'member',
        via: 'Claude Code',
        presence: 'here',
        doing: 'comparing 5xx by region',
        latest: {
          type: 'edge.finding',
          text: 'The 5xx rise starts at 15:45Z.',
          at: '2026-10-08T15:12:00.000Z',
          seq: 12,
          confidence: 'working-theory',
          basis: 'staged-claim',
        },
      },
    ]);
  });

  it('adds people seen only through what they wrote, after the people who are present', () => {
    const view = buildRoomView(
      input({
        people: [{ name: 'Bob', kind: 'member', presence: 'here' }],
        events: [ev(1, 'Carol', 'Rollback is ready.', 'chat.message'), ev(2, 'Diagnosis Agent', 'Reading CloudFront metrics.', 'agent.finding', { kind: 'agent' })],
      }),
    );
    expect(view.people.map((p) => p.name)).toEqual(['Bob', 'Diagnosis Agent', 'Carol']);
    expect(view.people[2]).not.toHaveProperty('presence');
  });

  it('keeps machine background out of the timeline and out of anyone\'s latest contribution', () => {
    const view = buildRoomView(
      input({
        events: [
          ev(1, 'Bob', 'Origin pool exhausted.'),
          ev(2, 'Bob', 'step 6 of 9', 'agent.step'),
          ev(3, 'Bob', 'captured 40 commands', 'edge.capture.summarized'),
          ev(4, 'Bob', '', 'chat.message'),
        ],
      }),
    );
    expect(view.timeline.map((e) => e.seq)).toEqual([1]);
    expect(view.people[0].latest?.seq).toBe(1);
  });

  it('bounds the timeline and the people, oldest timeline row first', () => {
    const events = Array.from({ length: ROOM_TIMELINE_MAX + 4 }, (_, i) => ev(i, `Person ${i}`, `note ${i}`));
    const view = buildRoomView(input({ events }));
    expect(view.timeline).toHaveLength(ROOM_TIMELINE_MAX);
    expect(view.timeline[0].seq).toBe(4);
    expect(view.timeline[ROOM_TIMELINE_MAX - 1].seq).toBe(ROOM_TIMELINE_MAX + 3);
    expect(view.people.length).toBeLessThanOrEqual(ROOM_PEOPLE_MAX);
  });

  it('cuts long free text with three dots and never splits a character', () => {
    const long = 'é'.repeat(400);
    const view = buildRoomView(input({ events: [ev(1, 'Bob', long)] }));
    expect(Array.from(view.timeline[0].text)).toHaveLength(280);
    expect(view.timeline[0].text.endsWith('...')).toBe(true);
    expect(clipRoomText('short')).toBe('short');
  });
});
