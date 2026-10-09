// RoomSearch.test.tsx — feature 20260921-101054 (FR-019, T032). String-render
// (react-dom/server), no jsdom: the pure hit list with results, the empty
// answer, the ten-hit cap, and the box's initial state.
import { renderToStaticMarkup } from 'react-dom/server';
import { RoomSearch, RoomSearchResults, jumpToSeq, MAX_HITS } from './RoomSearch';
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
