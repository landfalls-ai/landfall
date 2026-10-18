// ChatStream.threads.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-015 threads, FR-016 reactions, FR-017 unread / day separators / jump,
// FR-020 load-older, FR-034 read-only; T030). String-render (react-dom/server),
// no jsdom; the pure pieces are asserted directly.
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ChatStream,
  actorNames,
  authorNameOf,
  dayLabel,
  daySeparators,
  jumpVisible,
  ruledOutFromReactions,
  rowSeq,
  threadRuns,
  viewerReacted,
  type StreamRow,
} from './ChatStream';
import { projectReactions } from '../lib/projections/reactions';
import { projectThreads } from '../lib/projections/threads';
import { lastSeenKey, writeLastSeen } from '../lib/projections/unread';
import type { IncidentEvent } from '../api/incidents';

// Local noon today, not "now": a fixture a few minutes long that started at 23:55 crossed midnight and
// drew a day separator in the middle of a thread, which changed how many replies folded (seen 2026-10-18).
const NOON_TODAY = ((): number => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime();
})();
const at = (offsetMin: number, base = NOON_TODAY): string => new Date(base + offsetMin * 60_000).toISOString();

const chat = (seq: number, text: string, extra: Partial<IncidentEvent> & { payload?: Record<string, unknown> } = {}): IncidentEvent => ({
  seq,
  type: 'chat.message',
  actorId: 'user-dana',
  occurredAt: at(seq),
  ...extra,
  payload: { text, displayName: 'Dana', ...(extra.payload ?? {}) },
});
const reply = (seq: number, to: number, text: string, who = { actorId: 'user-maya', displayName: 'Maya' }): IncidentEvent =>
  chat(seq, text, { actorId: who.actorId, payload: { displayName: who.displayName, inReplyToSeq: to } });
const react = (seq: number, targetSeq: number, kind: string, actorId = 'user-maya', remove = false): IncidentEvent => ({
  seq,
  type: 'chat.reaction',
  actorId,
  occurredAt: at(seq),
  payload: { targetSeq, kind, displayName: actorId === 'user-maya' ? 'Maya' : 'Dana', ...(remove ? { remove: true } : {}) },
});

function render(events: IncidentEvent[], props: Partial<Parameters<typeof ChatStream>[0]> = {}): string {
  return renderToStaticMarkup(<ChatStream events={events} investigation="running" {...props} />);
}

describe('threadRuns (FR-015)', () => {
  it('pulls chat replies under their root and leaves everything else in place', () => {
    const rows: StreamRow[] = [chat(0, 'root'), chat(1, 'other'), reply(2, 0, 'r1'), reply(3, 2, 'r2 to r1')];
    const blocks = threadRuns(rows, projectThreads(rows as IncidentEvent[]));
    expect(blocks.map((b) => rowSeq(b.row))).toEqual([0, 1]);
    expect(blocks[0].replies.map(rowSeq)).toEqual([2, 3]);
    expect(blocks[1].replies).toEqual([]);
  });

  it('keeps a reply whose root is not visible in its own slot', () => {
    const all = [chat(0, 'root'), reply(1, 0, 'r')];
    const rows: StreamRow[] = [all[1]];
    const blocks = threadRuns(rows, projectThreads(all));
    expect(blocks).toHaveLength(1);
    expect(blocks[0].replies).toEqual([]);
  });
});

describe('daySeparators / dayLabel (FR-017)', () => {
  const now = new Date('2026-09-21T12:00:00');
  it('puts a separator before the first dated row and at every local day change', () => {
    const rows = [
      { occurredAt: '2026-09-19T09:00:00' },
      { occurredAt: '2026-09-19T10:00:00' },
      { occurredAt: undefined },
      { occurredAt: '2026-09-20T09:00:00' },
      { occurredAt: '2026-09-21T09:00:00' },
    ];
    const seps = daySeparators(rows, now);
    expect([...seps.keys()]).toEqual([0, 3, 4]);
    expect(seps.get(3)).toBe('Yesterday');
    expect(seps.get(4)).toBe('Today');
    expect(seps.get(0)).toContain('19');
  });
  it('adds the year only when it differs', () => {
    expect(dayLabel(new Date('2025-01-05T10:00:00'), now)).toMatch(/2025/);
    expect(dayLabel(new Date('2026-03-05T10:00:00'), now)).not.toMatch(/2026/);
  });
});

describe('reaction helpers (FR-016)', () => {
  const events = [chat(0, 'x'), react(1, 0, 'ruled_out'), react(2, 0, 'on_it', 'user-dana')];
  const reactions = projectReactions(events);
  it('viewerReacted / ruledOutFromReactions / actorNames / authorNameOf', () => {
    expect(viewerReacted(reactions, 0, 'ruled_out', 'user-maya')).toBe(true);
    expect(viewerReacted(reactions, 0, 'ruled_out', 'user-dana')).toBe(false);
    expect(viewerReacted(reactions, 0, 'on_it', undefined)).toBe(false);
    expect([...ruledOutFromReactions(reactions)]).toEqual([0]);
    const names = actorNames(events);
    expect(names.get('user-maya')).toBe('Maya');
    expect(names.get('user-dana')).toBe('Dana');
    expect(authorNameOf({ seq: 9, type: 'agent.finding', payload: {} }, names)).toBe('Beacon');
    expect(authorNameOf({ seq: 9, type: 'chat.message', actorId: 'user-maya', payload: {} }, names)).toBe('Maya');
  });
  it('jumpVisible', () => {
    expect(jumpVisible(0, 2000, 600)).toBe(true);
    expect(jumpVisible(1300, 2000, 600)).toBe(false);
  });
});

describe('<ChatStream> threads', () => {
  it('renders replies indented under the root with a qualifier, folded after five', () => {
    const events = [chat(0, 'root question'), chat(1, 'unrelated'), ...Array.from({ length: 7 }, (_, i) => reply(2 + i, 0, `reply ${i + 1}`))];
    const html = render(events);
    expect((html.match(/data-testid="thread"/g) ?? []).length).toBe(1);
    expect((html.match(/wr-row--reply/g) ?? []).length).toBe(7);
    expect((html.match(/replying to Dana/g) ?? []).length).toBe(7);
    expect(html).toContain('2 more replies');
    expect(html).toContain('<details class="wr-thread-more"');
    // the thread sits right after its root, before the unrelated row
    expect(html.indexOf('root question')).toBeLessThan(html.indexOf('reply 1'));
    expect(html.indexOf('reply 1')).toBeLessThan(html.indexOf('unrelated'));
  });
});

describe('<ChatStream> reactions', () => {
  const events = [chat(0, 'is it the CDN?'), react(1, 0, 'on_it'), react(2, 0, 'on_it', 'user-dana'), react(3, 0, 'pin')];

  it('shows pills with counts and names, and the actions row with four reactions + reply for a writer', () => {
    const html = render(events, { onReact: () => undefined, onReply: () => undefined, viewerId: 'user-maya' });
    expect(html).toContain('data-testid="reactions"');
    expect(html).toContain('on it · 2');
    expect(html).toContain('pinned · 1');
    expect(html).toContain('title="on it: Maya, Dana"');
    expect(html).toContain('wr-reaction-pill--mine');
    expect(html).toContain('data-testid="row-actions"');
    expect((html.match(/wr-react-btn/g) ?? []).length).toBeGreaterThanOrEqual(4);
    // the viewer already holds on_it and pin: those buttons are pressed
    expect(html).toContain('data-kind="on_it" aria-pressed="true"');
    expect(html).toContain('data-kind="pin" aria-pressed="true"');
    expect(html).toContain('data-kind="confirmed" aria-pressed="false"');
    expect(html).toContain('wr-reply-btn');
    // the reaction rows themselves are never chat rows
    expect(html).not.toContain('data-seq="1"');
  });

  it('read-only keeps the pills and drops every control', () => {
    const html = render(events, { onReact: () => undefined, onReply: () => undefined, onFlag: () => undefined, readOnly: true });
    expect(html).toContain('on it · 2');
    expect(html).not.toContain('row-actions');
    expect(html).not.toContain('wr-flag-btn');
  });

  it('a ruled-out reaction turns the finding chip to "ruled out"', () => {
    const finding: IncidentEvent = { seq: 0, type: 'agent.finding', occurredAt: at(0), payload: { text: 'CDN is fine', confidence: 'high' } };
    const html = render([finding, react(1, 0, 'ruled_out')]);
    expect(html.toLowerCase()).toContain('ruled out');
  });

  it('the flag control lives in the actions row now, still gated by onFlag', () => {
    const html = render([chat(0, 'x')], { onFlag: () => undefined });
    expect(html).toContain('data-testid="row-actions"');
    expect(html).toContain('wr-flag-btn');
    expect(render([chat(0, 'x')])).not.toContain('row-actions');
  });
});

describe('<ChatStream> unread divider, day separators, load-older (FR-017, FR-020)', () => {
  afterEach(() => {
    try {
      globalThis.localStorage.removeItem(lastSeenKey('inc-u'));
    } catch {
      /* ignore */
    }
  });

  it('renders "new since you left" before the first row newer than the last-seen seq', () => {
    writeLastSeen('inc-u', 1);
    const html = render([chat(0, 'seen a'), chat(1, 'seen b'), chat(2, 'fresh')], { incident: 'inc-u' });
    expect((html.match(/data-testid="unread-divider"/g) ?? []).length).toBe(1);
    expect(html.indexOf('seen b')).toBeLessThan(html.indexOf('unread-divider'));
    expect(html.indexOf('unread-divider')).toBeLessThan(html.indexOf('fresh'));
  });

  it('shows no divider on a first visit, when everything was seen, or without an incident', () => {
    expect(render([chat(0, 'a')], { incident: 'inc-u' })).not.toContain('unread-divider');
    writeLastSeen('inc-u', 5);
    expect(render([chat(0, 'a'), chat(1, 'b')], { incident: 'inc-u' })).not.toContain('unread-divider');
    expect(render([chat(0, 'a')])).not.toContain('unread-divider');
  });

  it('draws a day separator when the calendar day changes between rows', () => {
    const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60_000;
    const events = [chat(0, 'old', { occurredAt: new Date(twoDaysAgo).toISOString() }), chat(1, 'today', { occurredAt: new Date().toISOString() })];
    const html = render(events);
    expect((html.match(/data-testid="day-separator"/g) ?? []).length).toBe(2);
    expect(html).toContain('Today');
  });

  it('offers "load earlier messages" when older history exists, and nothing otherwise', () => {
    const html = render([chat(0, 'a')], { hasOlder: true, onLoadOlder: () => undefined });
    expect(html).toContain('data-testid="load-older"');
    expect(html).toContain('load earlier messages');
    expect(render([chat(0, 'a')])).not.toContain('load-older');
  });

  it('the jump control is absent until the viewer scrolls up', () => {
    expect(render([chat(0, 'a')])).not.toContain('wr-jump');
  });
});
