// SC-005 (specs/20261018-ui-overhaul): an empty room shows at most 15 interactive controls.
//
// How it is counted, the way the Phase 2 review counted: the room's CHROME (the header, the tab
// strip, the pane switch, the chat column's bar and composer), not the canvas or the chat content,
// as markup with every popover and menu closed. A control is a button, a link with an href, a text
// box, a select or a checkbox that is drawn: a button with the `hidden` attribute is not (the send
// button holds its place until there is something to send), a disabled button that is drawn still
// counts. Anything the stylesheet hides (the phone's app bar, the slim tab row) is not in this
// markup either: the tab strip is a slim row, and the pane switch replaces the tabs, in one-pane
// mode, by what the components render.
//
// The room is the one the review measured: a SEV3 incident that has just been declared, Beacon idle,
// the viewer alone in it, voice joined and muted (it auto-joins), nothing said, nothing built.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IncidentEvent } from '../api/incidents';
import { IncidentSubTabsView } from '../shared/IncidentSubTabs';
import { ResolveControl } from './ResolveControl';
import { RoomPanel } from './RoomPanel';
import { RoomPaneSwitch } from './RoomPaneSwitch';
import { WarRoomHeader } from './WarRoomHeader';
import { useWarroomStore } from './state/warroomStore';
import { roomLayoutMode } from './roomLayout';

// A static render reads zustand's INITIAL state, so a width the test sets would never be seen. Read the live one.
jest.mock('./state/warroomStore', () => {
  const actual = jest.requireActual('./state/warroomStore');
  const live = (selector: (s: unknown) => unknown = (s) => s): unknown => selector(actual.useWarroomStore.getState());
  return { ...actual, useWarroomStore: Object.assign(live, actual.useWarroomStore) };
});

const SLUG = 'acme';
const INCIDENT = 'inc-1';

/** The controls in a piece of markup, each named `tag:name` (its aria-label, else its text). */
export function controlsIn(html: string): string[] {
  const found: Array<{ at: number; name: string }> = [];
  const nameOf = (attrs: string, inner: string): string =>
    /aria-label="([^"]*)"/.exec(attrs)?.[1] ?? inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const drawn = (attrs: string): boolean => !/\shidden(=""|\s|$)/.test(attrs);
  for (const m of html.matchAll(/<(button|a|textarea|select)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const [, tag, attrs, inner] = m;
    if (!drawn(attrs) || (tag === 'a' && !/\shref=/.test(attrs))) continue;
    found.push({ at: m.index ?? 0, name: `${tag}:${nameOf(attrs, inner)}` });
  }
  for (const m of html.matchAll(/<input\b([^>]*)>/g)) {
    if (!drawn(m[1]) || /\stype="hidden"/.test(m[1])) continue;
    found.push({ at: m.index ?? 0, name: `input:${nameOf(m[1], '')}` });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.name);
}

describe('controlsIn (the counter itself)', () => {
  it('counts buttons, links with an href, text boxes, selects and checkboxes, and skips what is hidden', () => {
    const html =
      '<button type="button" aria-label="One">x</button><a href="/x">Two</a><a>NoHref</a><textarea aria-label="Three"></textarea>' +
      '<button type="button" hidden="">gone</button><input type="hidden" value="a"/><input type="checkbox" aria-label="Four"/><select aria-label="Five"></select>';
    expect(controlsIn(html)).toEqual(['button:One', 'a:Two', 'textarea:Three', 'input:Four', 'select:Five']);
  });
});

const DECLARED: IncidentEvent = { seq: 0, type: 'incident.opened', payload: { displayName: 'Dana' } };

function room(
  roomWidth: number,
  { voice = { joined: true, muted: true }, events = [DECLARED] }: { voice?: { joined: boolean; muted: boolean }; events?: IncidentEvent[] } = {},
): string {
  useWarroomStore.setState({ roomWidth, subTab: 'all', roomPane: 'chat' });
  const phone = roomLayoutMode(roomWidth) === 'one-pane';
  const client = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WarRoomHeader
        slug={SLUG}
        displayId="Acme 42"
        investigation="idle"
        status="open"
        severity="sev3"
        stage="triggered"
        width={roomWidth}
        onStart={() => undefined}
        onShareAgent={() => undefined}
        onShareIncident={() => undefined}
        onConnectAssistant={() => undefined}
        // The slots make the pill a control, as in the real room (it is a plain label with nothing to open).
        severitySlot={<i>severity</i>}
        stageSlot={<i>stage</i>}
        categorySlot={<i>classification</i>}
        resolveSlot={<ResolveControl status="open" onResolve={() => undefined} onReopen={() => undefined} compact />}
      />
      <RoomPaneSwitch slug={SLUG} incident={INCIDENT} view="canvas" />
      <IncidentSubTabsView slug={SLUG} incident={INCIDENT} active="canvas" onePane={phone} />
      <RoomPanel
        slug={SLUG}
        incident={INCIDENT}
        events={events}
        presence={[{ humanActorId: 'u-me', agentInstanceId: 'web:u-me:tab-1', displayName: 'Me', kind: 'member', status: 'present' }]}
        summary={[]}
        investigation="idle"
        onSend={() => undefined}
        sending={false}
        readOnly={false}
        onVoice={() => undefined}
        voiceJoined={voice.joined}
        voiceMicMuted={voice.muted}
        shareActions={{ onShareIncident: () => undefined, onShareAgent: () => undefined, onConnectAssistant: () => undefined }}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => useWarroomStore.setState({ roomWidth: 0, roomPane: 'canvas' }));

/** The names without the decorative glyphs the chips carry. */
const names = (html: string): string[] => controlsIn(html).map((n) => n.replace(/[✦◈✓]/g, ''));

describe('SC-005: an empty room shows at most 15 interactive controls', () => {
  // Before this was met (the Phase 2 review): 20 at 984 px and 19 at 390 px once Start held the phone row.
  // What left, and where it went: the muted microphone (the people popover, until it is unmuted or someone
  // speaks), the ⋯ room menu (it held only the voice control and a filter with no one to filter to), the
  // composer's InfoTip (the Beacon popover), the search (drawn once there is something to search) and
  // the send button (held in place, not drawn, until there is something to send).
  it('at 984 px of room (two panes, the full header): 15', () => {
    expect(roomLayoutMode(984)).toBe('two-pane');
    const html = room(984);
    expect(html).toContain('data-density="full"');
    expect(names(html)).toEqual([
      // header: back, the state pill, Resolve, Start investigation, more actions
      'a:Incidents',
      'button:Live, SEV3 · Triggered',
      'button:Resolve',
      'button:Start investigation',
      'button:More actions',
      // the tab strip: the current tab (Canvas) is not a link
      'a:Context',
      'a:Postmortem',
      'a:Comms',
      // the chat column's bar: people, Beacon, scope, collapse
      'button:Who is in the room · 1 in the room',
      'button:Beaconidle',
      'button:scope· 0',
      'button:Collapse the war-room panel',
      // the composer: add context, the message box, the "try" suggestion (send is not drawn until there is text)
      'button:Add context',
      'textarea:Message',
      'button:try: &quot;What changed in the last hour?&quot;',
    ]);
    expect(controlsIn(html).length).toBeLessThanOrEqual(15);
  });

  it('at 390 px (one pane, the pane switch in place of the tabs): 14', () => {
    expect(roomLayoutMode(390)).toBe('one-pane');
    const html = room(390);
    expect(html).toContain('data-density="phone"');
    expect(names(html)).toEqual([
      // header: back, the state pill, Start (Resolve is the first line of the pill's popover), more actions
      'a:Incidents',
      'button:SEV3Live, SEV3 · Triggered',
      'button:Start investigation',
      'button:More actions',
      // the pane switch: Chat, Canvas, Context, More (the tabs are not drawn, and there is no collapse)
      'button:Chat',
      'button:Canvas',
      'a:Context',
      'button:More',
      // the chat column's bar: people, Beacon, scope
      'button:Who is in the room · 1 in the room',
      'button:Beaconidle',
      'button:scope· 0',
      // the composer
      'button:Add context',
      'textarea:Message',
      'button:try: &quot;What changed in the last hour?&quot;',
    ]);
    expect(controlsIn(html).length).toBeLessThanOrEqual(15);
  });

  it('at 1440 px: 15', () => {
    expect(controlsIn(room(1440)).length).toBeLessThanOrEqual(15);
  });

  it('keeps the microphone off the bar while muted, and draws it once unmuted', () => {
    expect(names(room(984))).not.toContain('button:Muted · click to unmute');
    expect(names(room(984, { voice: { joined: true, muted: false } }))).toContain('button:In the voice conversation · click to mute');
    expect(names(room(984, { voice: { joined: false, muted: false } })).filter((n) => /voice conversation|microphone/i.test(n))).toEqual([]);
  });

  it('draws the search for a pinned attachment alone, and the empty room\'s count is unchanged without one', () => {
    const attached: IncidentEvent = {
      seq: 1,
      type: 'context.attached',
      actorId: 'u-me',
      payload: { kind: 'repo', ref: { owner: 'acme', repo: 'checkout-api' }, label: 'acme/checkout-api', displayName: 'Me' },
    };
    for (const width of [984, 390]) {
      const pinned = names(room(width, { events: [DECLARED, attached] }));
      expect(pinned).toContain('button:Search the room');
      // Nothing has been said, so the composer still offers its suggestion.
      expect(pinned.some((n) => n.startsWith('button:try:'))).toBe(true);
      // And without the attachment the bar is the empty room's: no search, 15 controls at 984 px and 14 at 390.
      const empty = names(room(width));
      expect(empty).not.toContain('button:Search the room');
      expect(empty).toHaveLength(width === 984 ? 15 : 14);
    }
  });

  it('does not take any of it away from a room that has begun: search and the full composer come with the first message', () => {
    const started: IncidentEvent[] = [DECLARED, { seq: 1, type: 'chat.message', actorId: 'u-me', payload: { text: 'seeing 5xx on /pay', displayName: 'Me' } }];
    const list = names(room(984, { events: started }));
    expect(list).toContain('button:Search the room');
    expect(list.some((n) => n.startsWith('button:try:'))).toBe(false);
  });
});
