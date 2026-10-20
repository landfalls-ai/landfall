// RoomPanel.test.tsx — the panel's pure pieces for feature 20260921-101054
// (FR-027): the `steer.recorded` payload and the append that follows a
// steering message. The component itself is a composition of tested parts
// (RosterStrip, ContextStrip, ChatStream, Composer) over live queries and is
// exercised in the browser, not here.
//
// The describe block at the bottom (2026-09-21 review, BLOCKING 1) is the
// exception: a full static render, the same QueryClientProvider +
// renderToStaticMarkup pattern RosterStrip.test.tsx uses, because the bug it
// covers is specifically that RoomPanel never forwarded the four card
// controls to ChatStream — a pure-helper test cannot see that omission.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IncidentEvent } from '../api/incidents';
import type { Activity, Presence } from '../api/warroom';
import { appendSteerAfter, firstRoomError, replyTargetFor, steerPayload, tokenSubjectOf, RoomPanel } from './RoomPanel';
import { foldChat } from './ChatStream';
import { VIEWER_NOTICE } from '../lib/readOnly';

// The real fold, counted: the panel and the stream must not each run it (Phase 2 review, finding 12).
jest.mock('./ChatStream', () => {
  const actual = jest.requireActual('./ChatStream');
  return { ...actual, foldChat: jest.fn(actual.foldChat) };
});

describe('steerPayload', () => {
  it('carries the focus and, when known, the seq of the message that steered', () => {
    expect(steerPayload('the 13:58 deploy', 12)).toEqual({ focus: 'the 13:58 deploy', sourceSeq: 12 });
    expect(steerPayload('the 13:58 deploy')).toEqual({ focus: 'the 13:58 deploy' });
    expect(steerPayload('x', -1)).toEqual({ focus: 'x' });
  });
});

describe('appendSteerAfter', () => {
  const cached: IncidentEvent[] = [
    { seq: 0, type: 'incident.opened', payload: {} },
    { seq: 1, type: 'chat.message', payload: { text: 'hi' } },
  ];

  it('claims the slot right after the message it follows, without a read', async () => {
    const append = jest.fn(async () => ({}));
    const fetchDelta = jest.fn(async () => []);
    await appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'the cache tier');
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledWith(3, { focus: 'the cache tier', sourceSeq: 2 });
    expect(fetchDelta).not.toHaveBeenCalled();
  });

  it('on a seq conflict, refetches the delta from the cached tail and retries once at the new tail', async () => {
    const append = jest
      .fn<Promise<unknown>, [number, Record<string, unknown>]>()
      .mockRejectedValueOnce(new Error('409 expectedSeq conflict'))
      .mockResolvedValueOnce({});
    const fetchDelta = jest.fn(async () => [
      { seq: 2, type: 'chat.message', payload: { text: '@Beacon focus on x' } },
      { seq: 3, type: 'chat.message', payload: { text: 'someone else' } },
    ]);
    await appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'x');
    expect(fetchDelta).toHaveBeenCalledWith(1);
    expect(append).toHaveBeenLastCalledWith(4, { focus: 'x', sourceSeq: 2 });
    expect(append).toHaveBeenCalledTimes(2);
  });

  it('surfaces any other refusal as-is, with no retry', async () => {
    const append = jest.fn(async () => {
      throw new Error('403 not a member');
    });
    const fetchDelta = jest.fn(async () => []);
    await expect(appendSteerAfter({ sourceSeq: 2, readCached: () => cached, fetchDelta, append }, 'x')).rejects.toThrow('403');
    expect(fetchDelta).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledTimes(1);
  });
});

// 2026-09-21 review (non-blocking): a failed reaction/steer/mapping append
// used to fail silently — `roomError` (wired into the composer's own inline
// error slot) is built from this pure precedence function so the "which
// error wins" rule is testable without mounting the component.
describe('firstRoomError', () => {
  it('is null when nothing failed', () => {
    expect(firstRoomError(null, undefined, null)).toBeNull();
    expect(firstRoomError()).toBeNull();
  });
  it('surfaces the first non-empty error, in argument order', () => {
    expect(firstRoomError(null, 'reaction failed', 'mapping failed')).toBe('reaction failed');
    expect(firstRoomError('context failed', null, null)).toBe('context failed');
  });
  it('skips an empty string (falsy) the same as null/undefined', () => {
    expect(firstRoomError('', 'real error')).toBe('real error');
  });
});

describe('replyTargetFor / tokenSubjectOf (existing helpers, pinned)', () => {
  it('builds the reply line from a row', () => {
    const events: IncidentEvent[] = [{ seq: 5, type: 'chat.message', actorType: 'human', payload: { text: 'the cache stampede', displayName: 'Ana' } }];
    expect(replyTargetFor(events, 5)).toMatchObject({ seq: 5, preview: 'the cache stampede' });
    expect(replyTargetFor(events, 6)).toBeNull();
  });
  it('reads the sub from a JWT and null otherwise', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'u-1' })).toString('base64url');
    expect(tokenSubjectOf(`h.${payload}.s`)).toBe('u-1');
    expect(tokenSubjectOf('nope')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2026-09-21 review, BLOCKING 1: `RoomPanel` accepted `onDecideMemory` /
// `onJudgeRelated` / `onConfirmMapping` / `onReviewStaged` on its `<ChatStream>`
// call for none of the four — every `MemoryProposalCard` / `RelatedIncidentsCard`
// / `ChangeCard` / `StagedPlaceholder` rendered read-only for every viewer,
// writable or not. Fixed by wiring all four through the panel's existing
// `useAppendRoomEvent` instance (memory/related) or `confirmRepoMapping`
// (mapping), and by threading an optional `onReviewStaged` from the host page.
// ---------------------------------------------------------------------------
describe('RoomPanel — the four card controls reach the cards (FR-028..FR-031)', () => {
  const SLUG = 'acme';
  const INCIDENT = 'inc-1';
  const presence: Presence[] = [];
  const summary: Activity[] = [];
  const events: IncidentEvent[] = [
    { seq: 0, type: 'incident.opened', payload: {} },
    {
      seq: 1,
      type: 'memory.proposed',
      payload: { facts: [{ key: 'f1', title: 'The cache TTL', summary: 'was 30s' }] },
    },
    {
      seq: 2,
      type: 'related.suggested',
      payload: { candidates: [{ incidentId: 'i-9', displayId: '9', title: 'Old cache stampede', score: 0.9 }] },
    },
    {
      seq: 3,
      type: 'changes.observed',
      payload: {
        repo: { owner: 'acme', repo: 'svc' },
        service: 'svc',
        commits: [],
        pulls: [],
        mappingStatus: 'pending-confirmation',
      },
    },
    {
      seq: 4,
      type: 'claim.staged',
      payload: { statement: 'origin latency spiked', claimClass: 'observation', displayName: 'Diagnosis Agent' },
    },
  ];

  function render(readOnly: boolean): string {
    const client = new QueryClient();
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <RoomPanel
          slug={SLUG}
          incident={INCIDENT}
          events={events}
          presence={presence}
          summary={summary}
          investigation="idle"
          onSend={() => undefined}
          sending={false}
          readOnly={readOnly}
          onReviewStaged={() => undefined}
        />
      </QueryClientProvider>,
    );
  }

  it('a writable room renders the related/change/staged controls; a memory proposal is read-only', () => {
    const html = render(false);
    // 20261002-second-brain-learning-cycle: the proposal card has no control
    // for anyone. The one accept-styled button left is the related card's.
    expect(html).toContain('memory-proposal-card');
    expect(html).toContain('Proposals were replaced by self-learning');
    expect(html).not.toContain('wr-card-expiry');
    expect(html).not.toMatch(/>Accept</);
    expect(html).toMatch(/>Related</); // RelatedIncidentsCard's "Related" button
    expect(html).toContain('confirm mapping'); // ChangeCard's control
    expect(html).toContain('wr-staged-review"'); // StagedPlaceholder's "review" BUTTON
    expect(html).not.toContain('wr-staged-review--static');
  });

  it('a read-only room renders the same four cards with no controls (FR-034)', () => {
    const html = render(true);
    expect(html).not.toContain('wr-card-btn--accept');
    expect(html).not.toMatch(/>Related</);
    expect(html).not.toContain('confirm mapping');
    expect(html).toContain('wr-staged-review--static'); // "review" as plain text
    // The cards themselves still render — only the controls are gone.
    expect(html).toContain('memory-proposal-card');
    expect(html).toContain('related-incidents-card');
    expect(html).toContain('change-card');
  });

  it('mounts the catch-up card between the room bar and the chat, keyed on the head seq', () => {
    const client = new QueryClient();
    client.setQueryData(['catch-up', SLUG, INCIDENT, 4], {
      title: 'T',
      asOf: '2026-10-17T10:30:00.000Z',
      asOfSeq: 4,
      audience: 'room',
      pagesIncluded: true,
      empty: false,
      known: { items: [{ seq: 1, text: 'Pool saturated', kind: 'established' }], more: 0 },
      tried: { items: [], more: 0 },
      pending: { items: [], more: 0 },
    });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <RoomPanel
          slug={SLUG}
          incident={INCIDENT}
          events={events}
          presence={presence}
          summary={summary}
          investigation="idle"
          onSend={() => undefined}
          sending={false}
          onReviewStaged={() => undefined}
        />
      </QueryClientProvider>,
    );
    expect(html).toContain('aria-label="Catch up"');
    expect(html).toContain('Pool saturated');
  });
});

// Phase 2 review finding 12: "is the stream empty" used to repeat the chat fold, a linear pass over every
// event, once in the panel and again in the stream. The panel folds once per render and hands the result down.
describe('RoomPanel: the chat is folded once', () => {
  const room = (n: number): IncidentEvent[] => {
    const out: IncidentEvent[] = [{ seq: 0, type: 'incident.opened', payload: {} }, { seq: 1, type: 'agent.run.started', payload: {} }];
    for (let i = 2; i < n; i++) {
      out.push(i % 5 === 0 ? { seq: i, type: 'chat.message', actorType: 'human', payload: { text: `m${i}`, displayName: 'Ana' } } : { seq: i, type: 'agent.step', payload: { text: `s${i}`, runSeq: 1 } });
    }
    return out;
  };
  const renderRoom = (events: IncidentEvent[]): string =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RoomPanel slug="acme" incident="inc-1" events={events} presence={[]} summary={[]} investigation="running" onSend={() => undefined} sending={false} />
      </QueryClientProvider>,
    );

  it('computes the fold once for a room of any size, however many things ask whether it is empty', () => {
    const mocked = foldChat as jest.Mock;
    for (const n of [3, 400, 2500]) {
      mocked.mockClear();
      renderRoom(room(n));
      expect(mocked).toHaveBeenCalledTimes(1);
    }
  });

  it('feeds the composer\'s try suggestion and the bar\'s search from that one fold', () => {
    const quiet = renderRoom([{ seq: 0, type: 'incident.opened', payload: {} }]);
    expect(quiet).toContain('wr-composer-try');
    expect(quiet).not.toContain('room-bar-search-open');
    const talking = renderRoom(room(40));
    expect(talking).not.toContain('wr-composer-try');
    expect(talking).toContain('room-bar-search-open');
  });

  it('draws the search for a pinned attachment before any message, while the stream still counts as empty', () => {
    const attached: IncidentEvent = {
      seq: 1,
      type: 'context.attached',
      actorId: 'u-me',
      payload: { kind: 'repo', ref: { owner: 'acme', repo: 'checkout-api' }, label: 'acme/checkout-api', displayName: 'Me' },
    };
    const pinned = renderRoom([{ seq: 0, type: 'incident.opened', payload: { displayName: 'Me' } }, attached]);
    // Nothing has been said, so the composer still offers its suggestion; there is something to find, so the bar offers search.
    expect(pinned).toContain('wr-composer-try');
    expect(pinned).toContain('room-bar-search-open');
    // The same room without the attachment draws neither the search nor anything else new.
    expect(renderRoom([{ seq: 0, type: 'incident.opened', payload: { displayName: 'Me' } }])).not.toContain('room-bar-search-open');
  });
});

// landfalls-ai/landfall#2408: a viewer reads the whole room and writes nothing in it. The page passes
// `readOnly`; the panel shows no message box, no reaction or reply, and says why in one line.
describe('RoomPanel for a viewer who may not write', () => {
  const chat: IncidentEvent[] = [
    { seq: 0, type: 'incident.opened', payload: {} },
    { seq: 1, type: 'chat.message', actorType: 'human', actorId: 'u1', payload: { text: 'checkout is returning 5xx', displayName: 'Dana' } },
  ];
  const renderPanel = (readOnly: boolean): string =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RoomPanel
          slug="acme"
          incident="inc-1"
          events={chat}
          presence={[]}
          summary={[]}
          investigation="idle"
          onSend={() => undefined}
          sending={false}
          readOnly={readOnly}
          shareActions={{ onShareIncident: () => undefined, onShareAgent: () => undefined, onConnectAssistant: () => undefined }}
        />
      </QueryClientProvider>,
    );

  it('shows the conversation and no message box, reaction, reply or flag', () => {
    const html = renderPanel(true);
    expect(html).toContain('checkout is returning 5xx');
    for (const control of ['wr-composer', 'wr-react-btn', 'wr-reply-btn', 'wr-flag-btn', 'wr-composer-stack']) {
      expect(html).not.toContain(control);
    }
  });

  it('says once, where the message box would be, that they are reading as a viewer', () => {
    const html = renderPanel(true);
    expect(html).toContain('data-testid="viewer-notice"');
    expect(html).toContain(VIEWER_NOTICE);
    expect(html.split(VIEWER_NOTICE)).toHaveLength(2);
    expect(html.indexOf('checkout is returning 5xx')).toBeLessThan(html.indexOf('viewer-notice'));
  });

  it('a member who may write gets the message box and no notice, so the viewer case means something', () => {
    const html = renderPanel(false);
    expect(html).toContain('wr-composer');
    expect(html).toContain('wr-reply-btn');
    expect(html).not.toContain('viewer-notice');
    expect(html).not.toContain(VIEWER_NOTICE);
  });
});
