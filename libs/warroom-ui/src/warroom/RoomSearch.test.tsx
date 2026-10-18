// RoomSearch.test.tsx — feature 20260921-101054 (FR-019, T032). String-render
// (react-dom/server), no jsdom: the pure hit list with results, the empty
// answer, the ten-hit cap, and the box's initial state.
import { renderToStaticMarkup } from 'react-dom/server';
import { RoomSearch, RoomSearchResults, jumpToSeq, roomHasSearchableContent, MAX_HITS } from './RoomSearch';
import type { IncidentEvent } from '../api/incidents';
import type { RoomSearchHit } from '../api/warroom';

jest.mock('../api/warroom', () => ({
  ...jest.requireActual('../api/warroom'),
  searchRoom: jest.fn(() => new Promise(() => undefined)),
}));

const hit = (seq: number, snippet: string, by = 'Dana'): RoomSearchHit => ({
  seq,
  type: 'chat.message',
  by,
  snippet,
  occurredAt: '2026-09-21T10:15:00.000Z',
});

describe('<RoomSearchResults>', () => {
  it('lists snippet, author and time per hit, each a jump button', () => {
    const html = renderToStaticMarkup(
      <RoomSearchResults query="rollback" hits={[hit(4, 'we should roll back the origin'), hit(9, 'rollback done', 'Maya')]} onJump={() => undefined} />,
    );
    expect(html).toContain('data-testid="room-search-results"');
    expect((html.match(/wr-search-hit-btn/g) ?? []).length).toBe(2);
    expect(html).toContain('we should roll back the origin');
    expect(html).toContain('Dana');
    expect(html).toContain('Maya');
    expect(html).toContain('wr-search-time');
  });

  it('caps the list at ten hits', () => {
    const hits = Array.from({ length: 14 }, (_, i) => hit(i, `hit ${i}`));
    const html = renderToStaticMarkup(<RoomSearchResults query="hit" hits={hits} onJump={() => undefined} />);
    expect((html.match(/wr-search-hit-btn/g) ?? []).length).toBe(MAX_HITS);
  });

  it('says so when nothing matches, and renders nothing for an empty query', () => {
    expect(renderToStaticMarkup(<RoomSearchResults query="zzz" hits={[]} onJump={() => undefined} />)).toContain('No messages match');
    expect(renderToStaticMarkup(<RoomSearchResults query="  " hits={[]} onJump={() => undefined} />)).toBe('');
  });
});

describe('<RoomSearch>', () => {
  it('renders the input closed, with no results, before anything is typed', () => {
    const html = renderToStaticMarkup(<RoomSearch slug="acme" incident="inc-1" />);
    expect(html).toContain('data-testid="room-search"');
    expect(html).toContain('aria-label="Search the room"');
    expect(html).not.toContain('room-search-results');
  });
});

describe('jumpToSeq', () => {
  it('is a no-op without a document', () => {
    expect(jumpToSeq(3)).toBe(false);
  });
});

// The bar draws its search when the room has something the server's search can find. That is wider
// than the chat stream: a pinned attachment before the first message counts, a room that has only just
// been declared does not.
describe('roomHasSearchableContent', () => {
  const declared: IncidentEvent = { seq: 0, type: 'incident.opened', payload: { displayName: 'Dana', title: 'Checkout 5xx' } };
  const attached: IncidentEvent = {
    seq: 1,
    type: 'context.attached',
    actorId: 'u-dana',
    payload: { kind: 'repo', ref: { owner: 'acme', repo: 'checkout-api' }, label: 'acme/checkout-api', displayName: 'Dana' },
  };

  it('is false for a room that has only been declared, however the declaration reads', () => {
    expect(roomHasSearchableContent([])).toBe(false);
    expect(roomHasSearchableContent([declared])).toBe(false);
    // A declaration carrying a description is still the room's own line, not something said in it.
    expect(roomHasSearchableContent([{ ...declared, payload: { ...declared.payload, description: 'Orders failing' } }])).toBe(false);
    // The bare legacy declaration says nothing at all.
    expect(roomHasSearchableContent([{ seq: 0, type: 'incident.opened', payload: {} }])).toBe(false);
  });

  it('is true for a pinned attachment before anyone has said anything', () => {
    expect(roomHasSearchableContent([declared, attached])).toBe(true);
  });

  it('is false again once that attachment is removed', () => {
    const detached: IncidentEvent = { seq: 2, type: 'context.detached', actorId: 'u-dana', payload: { attachedSeq: 1, displayName: 'Dana' } };
    expect(roomHasSearchableContent([declared, attached, detached])).toBe(false);
  });

  it('is true for anything with prose the server reads: a note, a finding, a described widget', () => {
    expect(roomHasSearchableContent([declared, { seq: 1, type: 'chat.message', payload: { text: 'seeing 5xx on /pay' } }])).toBe(true);
    expect(roomHasSearchableContent([declared, { seq: 1, type: 'edge.finding', payload: { statement: 'the pool is exhausted' } }])).toBe(true);
    expect(roomHasSearchableContent([declared, { seq: 1, type: 'agent.widget.created', payload: { description: 'p99 by route' } }])).toBe(true);
    // `label` is one of the server's prose fields too (room-state.port.ts SEARCH_TEXT_FIELDS).
    expect(roomHasSearchableContent([declared, { seq: 1, type: 'edge.note', payload: { label: 'checkout pool' } }])).toBe(true);
  });

  it('is true for a shared file, which the server finds by its name', () => {
    expect(roomHasSearchableContent([declared, { seq: 1, type: 'artifact.shared', payload: { filename: 'graph.png' } }])).toBe(true);
  });

  it('is false for events that carry no prose', () => {
    const quiet: IncidentEvent[] = [
      declared,
      { seq: 1, type: 'severity.changed', payload: { to: 'sev2' } },
      { seq: 2, type: 'chat.reaction', payload: { targetSeq: 1, emoji: '+1' } },
      { seq: 3, type: 'chat.message', payload: { text: '   ' } },
    ];
    expect(roomHasSearchableContent(quiet)).toBe(false);
  });
});
