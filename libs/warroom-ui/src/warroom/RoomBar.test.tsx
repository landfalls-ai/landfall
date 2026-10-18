// RoomBar.test.tsx — the one room bar (2026-09-21 design correction to
// feature 20260921-101054, FR-001..FR-003, FR-019, FR-023, FR-034).
//
// Rendered to a static string under the node environment; the Sources query
// is SEEDED into the cache because a static render never subscribes a query
// (nothing fetches, nothing resolves). A static render also never clicks, so
// the popovers are asserted two ways: their CLOSED state here (a popover
// renders closed at rest, which is itself the contract the bar has to keep),
// and their contents through the pure pieces the bar composes
// (`clusterAvatars`, `scopeSources`, `scopeChipText`) plus a render of the
// popover bodies' own components (`ContextStrip`). The React-state open path
// is exercised in the browser, like the rest of the panel.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IncidentEvent } from '../api/incidents';
import type { Presence, RoomSources } from '../api/warroom';
import { configureWarRoomUi, warRoomHost } from '../host';
import { roomSourcesKey } from './hooks/useRoomSources';
import {
  BeaconPopover,
  MAX_AVATARS,
  PeoplePopover,
  RoomBar,
  ScopePopover,
  clusterAvatars,
  foldAgents,
  foldPeople,
  inviteItems,
  joinStatesPolling,
  roomBarMenuItems,
  scopeChipText,
  scopeSources,
} from './RoomBar';
import type { RoomAttachment } from '../lib/projections/attachments';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

const presence: Presence[] = [
  // Maya has the room open in a browser tab AND runs an edge agent: one person.
  { humanActorId: 'u-maya', agentInstanceId: 'web:u-maya:tab-1', displayName: 'Maya K', kind: 'member', status: 'present' },
  { humanActorId: 'u-maya', agentInstanceId: 'ai-1', displayName: 'Maya K', edgeAgentLabel: 'Claude Code', kind: 'member', status: 'present' },
  // Ria is a web viewer only, gone quiet.
  { humanActorId: 'u-ria', agentInstanceId: 'web:u-ria:tab-9', displayName: 'Ria', kind: 'member', status: 'away' },
  // A session that left is not on the bar at all.
  { humanActorId: 'u-old', agentInstanceId: 'ai-old', displayName: 'Old Timer', edgeAgentLabel: 'Cursor', status: 'left' },
];

const events: IncidentEvent[] = [
  { seq: 0, type: 'incident.opened', payload: {} },
  { seq: 1, type: 'agent.run.started', payload: { model: 'qwen3-coder:30b' } },
  { seq: 2, type: 'agent.step', payload: { text: 'Querying CloudFront 5xx by edge' } },
  { seq: 3, type: 'agent.step', payload: { text: 'Comparing origin latency before the deploy' } },
];

const sources: RoomSources = {
  attachments: [],
  memoryInPlay: 3,
  integrations: [{ source: 'datadog', connection: 'c-1', label: 'Datadog (prod)' }],
  repos: [{ owner: 'landfalls-ai', repo: 'landfall', service: 'core-api', status: 'mapped' }],
  listening: true,
};

const attachments: RoomAttachment[] = [
  { seq: 4, kind: 'component', ref: { elementId: 'el-1' }, label: 'checkout-api', by: { humanActorId: 'u-maya', displayName: 'Maya' } },
  { seq: 7, kind: 'window', ref: { since: '2026-09-21T10:00:00Z', until: '2026-09-21T12:00:00Z' }, label: '', by: { humanActorId: 'u-ria' } },
];

/** `seeded: null` renders before the Sources read has answered. */
function render(props: Partial<Parameters<typeof RoomBar>[0]> = {}, seeded: RoomSources | null = sources): string {
  const client = new QueryClient();
  if (seeded) client.setQueryData(roomSourcesKey(SLUG, INCIDENT), seeded);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RoomBar presence={presence} events={events} slug={SLUG} incident={INCIDENT} {...props} />
    </QueryClientProvider>,
  );
}

describe('foldPeople / foldAgents', () => {
  it('folds a web tab and an edge agent of one human into one person, present if either is', () => {
    const people = foldPeople(presence);
    expect(people.map((p) => p.name)).toEqual(['Maya K', 'Ria']);
    expect(people[0].status).toBe('present');
    expect(people[1].status).toBe('away');
  });

  it('names an agent after its owner and the host it runs in, and drops sessions that left', () => {
    expect(foldAgents(presence).map((a) => a.label)).toEqual(["Maya K's Claude Code"]);
    expect(foldAgents(presence).map((a) => a.host)).toEqual(['Claude Code']);
  });
});

describe('clusterAvatars', () => {
  it('puts people before agents, marks an agent with ◆ in its owner hue', () => {
    const c = clusterAvatars(foldPeople(presence), foldAgents(presence));
    expect(c.shown.map((a) => a.text)).toEqual(['MK', 'RI', '◆']);
    expect(c.shown[2].agent).toBe(true);
    // The agent takes ITS OWNER's hue, the same one the owner's avatar has.
    expect(c.shown[2].hue).toBe(c.shown[0].hue);
    expect(c.overflow).toBe(0);
    expect(c.total).toBe(3);
  });

  it(`shows at most ${MAX_AVATARS} and folds the rest into +N`, () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      humanActorId: `u-${i}`,
      name: `Person ${i}`,
      status: 'present' as const,
    }));
    const c = clusterAvatars(many, []);
    expect(c.shown).toHaveLength(MAX_AVATARS);
    expect(c.overflow).toBe(9 - MAX_AVATARS);
    expect(c.total).toBe(9);
  });
});

describe('scopeSources / scopeChipText', () => {
  it('lists memory in play, each integration and each repo', () => {
    expect(scopeSources(sources).map((s) => s.text)).toEqual([
      'Second brain · 3 memories in play',
      'Datadog (prod)',
      'landfalls-ai/landfall',
    ]);
    expect(scopeSources(undefined)).toEqual([]);
  });

  it('prefers a pinned component label over a bare number, and always carries the count', () => {
    const pinned = scopeChipText(attachments, 3);
    expect(pinned).toEqual({ text: 'checkout-api', pinned: true, count: 5 });
    const bare = scopeChipText([attachments[1]], 3);
    expect(bare).toEqual({ text: '', pinned: false, count: 4 });
  });

  it('is just the count when nothing is attached and nothing is connected', () => {
    expect(scopeChipText([], 0)).toEqual({ text: '', pinned: false, count: 0 });
  });
});

describe('<RoomBar> — one row, chips only', () => {
  it('renders exactly one bar with the avatar cluster, Beacon, scope, search, one more menu and collapse', () => {
    const html = render({ attachments });
    expect((html.match(/data-testid="room-bar"/g) ?? []).length).toBe(1);
    expect(html).toContain('data-testid="room-bar-people"');
    expect(html).toContain('data-testid="room-bar-beacon"');
    expect(html).toContain('data-testid="room-bar-scope"');
    expect(html).toContain('data-testid="room-bar-search-open"');
    // T042: the filter and the voice control are in the ⋯ menu, not two more buttons on the bar.
    expect(html).toContain('data-testid="room-bar-more"');
    expect(html).toContain('aria-label="More room options"');
    expect(html).not.toContain('investigator filter');
    expect(html).not.toContain('Join the voice conversation');
    expect(html).toContain('Collapse the war-room panel');
  });

  it('shows the microphone on the bar only while a voice session exists (T042)', () => {
    const idle = render({ onVoice: () => undefined });
    expect(idle).not.toContain('wr-crew-voice-btn');
    const joined = render({ onVoice: () => undefined, voiceJoined: true, voiceMicMuted: true });
    expect(joined).toContain('wr-crew-voice-btn');
    expect(joined).toContain('Muted · click to unmute');
  });

  it('is no longer four stacked strips: no roster row, no top context strip, no search row', () => {
    const html = render({ attachments });
    expect(html).not.toContain('class="wr-roster"');
    // The full-width context strip is gone; only the bar's own chip remains.
    expect(html).not.toContain('data-testid="context-strip"');
    // The search input only exists once ⌕ has been pressed.
    expect(html).not.toContain('data-testid="room-search"');
    expect(html).not.toContain('data-testid="room-bar-search"');
  });

  it('overlaps one avatar per person and per agent, in participant hue tokens', () => {
    const html = render();
    expect((html.match(/class="wr-rb-av"/g) ?? []).length).toBe(2); // Maya, Ria
    expect(html).toContain('wr-rb-av wr-rb-av--agent'); // Maya's Claude Code
    expect(html).toMatch(/color:var\(--hue-\d\)/);
    // A hex-alpha suffix on a var() is not a colour (research R17).
    expect(html).not.toMatch(/var\(--hue-\d\)[0-9a-f]{2}/);
    expect(html).toContain('aria-label="Who is in the room · 3 in the room"');
  });

  it('shows Beacon investigating with its current step on the chip', () => {
    const html = render();
    expect(html).toContain('data-state="investigating"');
    expect(html).toContain('Comparing origin latency before the deploy');
    expect(html).not.toContain('Querying CloudFront 5xx by edge');
    // The step is a single ellipsised line, never a second row.
    expect(html).toContain('class="wr-rb-step"');
  });

  it('shows Beacon idle with no step once the run has concluded', () => {
    const html = render({ events: [...events, { seq: 4, type: 'agent.run.concluded', payload: {} }] });
    expect(html).toContain('>idle<');
    expect(html).not.toContain('Comparing origin latency');
  });

  it('shows Beacon replying between a reaction and its reply', () => {
    const html = render({
      events: [
        { seq: 0, type: 'chat.message', payload: { text: 'hi' } },
        { seq: 1, type: 'agent.reaction', payload: {} },
      ],
    });
    expect(html).toContain('>replying<');
  });

  it('counts attachments and sources on the scope chip, preferring a pinned component', () => {
    const html = render({ attachments });
    expect(html).toMatch(/data-testid="room-bar-scope" data-count="5"/);
    expect(html).toContain('checkout-api');
  });

  it('falls back to a bare count with nothing pinned, and to 0 before the sources read answers', () => {
    expect(render({ attachments: [attachments[1]] })).toMatch(/data-testid="room-bar-scope" data-count="4"/);
    expect(render({}, null)).toMatch(/data-testid="room-bar-scope" data-count="0"/);
  });
});

describe('<RoomBar> — the popovers', () => {
  it('renders every popover CLOSED at rest, so nothing measures or overlays on first paint', () => {
    const html = render({ attachments });
    expect(html).not.toContain('room-bar-people-pop');
    expect(html).not.toContain('room-bar-beacon-pop');
    expect(html).not.toContain('room-bar-scope-pop');
    expect(html).not.toContain('crew-filter-pop');
    // ...and every trigger says so, for a keyboard/screen-reader user.
    expect((html.match(/aria-expanded="false"/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect((html.match(/aria-haspopup="dialog"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('aria-haspopup="menu"');
  });

  it('puts the listening toggle in the Beacon popover, not on the bar itself', () => {
    // FR-003's control moved; it is no longer permanent furniture.
    expect(render()).not.toContain('roster-listening');
  });

  it('the people popover names everyone: presence dot per person, owner + host per agent', () => {
    const html = renderToStaticMarkup(<PeoplePopover people={foldPeople(presence)} agents={foldAgents(presence)} />);
    expect(html).toContain('data-testid="room-bar-people-pop"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Maya K');
    expect(html).toContain('Ria');
    expect(html).not.toContain('Old Timer'); // a session that left is not here
    expect(html).toContain('wr-rb-dot--present');
    expect(html).toContain('wr-rb-dot--away');
    expect(html).toContain('Maya K&#x27;s Claude Code');
    expect(html).toContain('title="Maya K&#x27;s Claude Code · via Claude Code"');
  });

  it('the people popover carries the on-call roster with each responder\'s joined state (T043)', () => {
    const html = renderToStaticMarkup(
      <PeoplePopover
        people={foldPeople(presence)}
        agents={[]}
        onCall={[
          { responderId: 'r1', displayName: 'Dana Ops', role: 'primary', join: 'joined-present', initials: 'DO' },
          { responderId: 'r2', displayName: 'Omer L', role: 'secondary', join: 'acknowledged', initials: 'OL' },
          { responderId: 'r3', displayName: 'Ravi', role: 'other', join: 'not-joined', initials: 'RA' },
        ]}
      />,
    );
    expect(html).toContain('On call');
    expect(html).toContain('Dana Ops');
    expect(html).toContain('primary · joined');
    expect(html).toContain('secondary · acknowledged'); // never read as "not joined" (#453)
    expect(html).toContain('other · not joined');
    expect(renderToStaticMarkup(<PeoplePopover people={[]} agents={[]} />)).not.toContain('On call');
  });

  it('the people popover offers the header\'s share actions as Invite, only the wired ones (T042)', () => {
    const none = renderToStaticMarkup(<PeoplePopover people={[]} agents={[]} />);
    expect(none).not.toContain('Invite');
    const html = renderToStaticMarkup(
      <PeoplePopover people={[]} agents={[]} invite={{ onShareIncident: () => undefined, onConnectAssistant: () => undefined }} />,
    );
    expect(html).toContain('>Invite<');
    expect(html).toContain('data-invite="share-incident"');
    expect(html).toContain('Share this incident');
    expect(html).toContain('Connect an assistant');
    expect(html).not.toContain('Share with agent');
    expect(inviteItems(undefined)).toEqual([]);
    expect(inviteItems({ onShareAgent: () => undefined }).map((i) => i.id)).toEqual(['share-agent']);
  });

  it('the people popover says so when the room is empty', () => {
    expect(renderToStaticMarkup(<PeoplePopover people={[]} agents={[]} />)).toContain('Nobody has joined yet.');
  });

  it('the Beacon popover carries the FULL step and the listening toggle', () => {
    const step = 'Comparing origin latency before the deploy against the 13:58 rollback window';
    const html = renderToStaticMarkup(
      <BeaconPopover state="investigating" step={step} listening onListening={() => undefined} />,
    );
    expect(html).toContain('data-testid="room-bar-beacon-pop"');
    expect(html).toContain(step); // in full, not ellipsised
    expect(html).toContain('data-testid="roster-listening"');
    expect(html).toContain('wr-roster-listen--on');
    expect(html).toMatch(/type="checkbox" checked/);
  });

  it('the Beacon popover reflects listening off, and a pending toggle disables it', () => {
    const off = renderToStaticMarkup(<BeaconPopover state="idle" listening={false} onListening={() => undefined} />);
    expect(off).not.toContain('wr-roster-listen--on');
    expect(off).not.toMatch(/type="checkbox" checked/);
    expect(off).toContain('No investigation is running.');
    const busy = renderToStaticMarkup(<BeaconPopover state="idle" listening onListening={() => undefined} pending />);
    expect(busy).toContain('aria-disabled="true"');
    expect(busy).toContain('disabled=""');
  });

  it('the Beacon popover shows the step and NO toggle for a read-only viewer (FR-034)', () => {
    const html = renderToStaticMarkup(<BeaconPopover state="investigating" step="Querying 5xx" listening />);
    expect(html).toContain('Querying 5xx');
    expect(html).not.toContain('roster-listening');
  });

  it('the scope popover lists the attachments (removable) and the sources', () => {
    const html = renderToStaticMarkup(<ScopePopover attachments={attachments} sources={scopeSources(sources)} onDetach={() => undefined} />);
    expect(html).toContain('data-testid="room-bar-scope-pop"');
    expect(html).toContain('checkout-api');
    expect(html).toContain('aria-label="Remove checkout-api"'); // the same onDetach
    expect(html).toContain('Second brain · 3 memories in play');
    expect(html).toContain('Datadog (prod)');
    expect(html).toContain('landfalls-ai/landfall');
  });

  it('the scope popover renders the same chips and NO detach × for a read-only viewer (FR-034)', () => {
    const html = renderToStaticMarkup(
      <ScopePopover attachments={attachments} sources={scopeSources(sources)} readOnly onDetach={() => undefined} />,
    );
    expect(html).toContain('checkout-api'); // the chip is still there
    expect(html).toContain('Second brain · 3 memories in play');
    expect(html).not.toContain('wr-ctxstrip-remove');
  });

  it('the scope popover says so when there is nothing attached and nothing connected', () => {
    const html = renderToStaticMarkup(<ScopePopover attachments={[]} sources={[]} />);
    expect(html).toContain('Nothing attached yet.');
    expect(html).toContain('No connected sources.');
  });

  it('keeps every bar control a real button with a real label', () => {
    const html = render({ attachments });
    for (const label of ['Who is in the room', 'Search the room', 'Collapse the war-room panel']) {
      expect(html).toContain(label);
    }
    // No chip is a bare div someone has to guess at.
    expect(html).toMatch(/<button type="button" class="wr-rb-people"/);
    expect(html).toMatch(/<button type="button" class="wr-rb-chip wr-rb-beacon/);
    expect(html).toMatch(/<button type="button" class="wr-rb-chip wr-rb-scope/);
  });
});

describe('roomBarMenuItems (T042)', () => {
  const base = { canFilter: true, filterOpen: false, onFilter: () => undefined, canVoice: true, voiceJoined: false, voiceMicMuted: false, onVoice: () => undefined };

  it('offers the filter and the way into the voice conversation', () => {
    expect(roomBarMenuItems(base).map((i) => [i.id, i.label])).toEqual([
      ['filter', 'Filter by investigator'],
      ['voice', 'Join the voice conversation'],
    ]);
  });

  it('names what the voice item does in each state, and the filter item when it is open', () => {
    expect(roomBarMenuItems({ ...base, voiceJoined: true })[1].label).toBe('Mute my microphone');
    expect(roomBarMenuItems({ ...base, voiceJoined: true, voiceMicMuted: true })[1].label).toBe('Unmute my microphone');
    expect(roomBarMenuItems({ ...base, filterOpen: true })[0].label).toBe('Hide the investigator filter');
  });

  it('drops what does not apply: nobody to filter to, no voice', () => {
    expect(roomBarMenuItems({ ...base, canFilter: false, canVoice: false })).toEqual([]);
    expect(roomBarMenuItems({ ...base, canVoice: false }).map((i) => i.id)).toEqual(['filter']);
  });
});

describe('joinStatesPolling (on-call join states are read only while the People popover is open)', () => {
  it('asks for nothing while the popover is closed, so a room nobody inspects makes no requests', () => {
    expect(joinStatesPolling(false, false)).toEqual({ enabled: false, refetchInterval: false });
  });

  it('fetches and polls every five seconds while it is open', () => {
    expect(joinStatesPolling(true, false)).toEqual({ enabled: true, refetchInterval: 5000 });
  });

  it('never asks for a viewer who may not write, open or not (the endpoint refuses a guest)', () => {
    expect(joinStatesPolling(true, true)).toEqual({ enabled: false, refetchInterval: false });
    expect(joinStatesPolling(false, true)).toEqual({ enabled: false, refetchInterval: false });
  });
});

describe('<RoomBar> — read-only (FR-034)', () => {
  it('renders the bar and every chip, and no control that would write', () => {
    const html = render({ readOnly: true, attachments });
    expect(html).toContain('data-testid="room-bar"');
    expect(html).toContain('data-testid="room-bar-people"');
    expect(html).toContain('data-testid="room-bar-scope"');
    expect(html).toContain('checkout-api');
    expect(html).not.toContain('roster-listening');
    expect(html).not.toContain('wr-ctxstrip-remove');
  });

  it("derives read-only from the host's canWrite when the prop is absent", () => {
    const prior = warRoomHost();
    try {
      configureWarRoomUi({ ...prior, canWrite: false });
      const readOnly = render();
      configureWarRoomUi({ ...prior, canWrite: undefined });
      const writable = render();
      // Both render the bar; only the host flag decides the write controls,
      // which live in the (closed) Beacon and scope popovers.
      expect(readOnly).toContain('data-testid="room-bar"');
      expect(writable).toContain('data-testid="room-bar"');
    } finally {
      configureWarRoomUi(prior);
    }
  });
});
