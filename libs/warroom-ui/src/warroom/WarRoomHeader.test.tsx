// The incident header (feature 048, reworked by specs/20261018-ui-overhaul T037).
// One row: [back] id · title [state pill] timer [votes] [Resolve|Reopen] [Start] [⋯].
// Rendered to a static string (no jsdom needed); a Radix popover or the ds Menu renders
// its content only when open, so those are read through `defaultOpen` props and the
// pure `headerMenuItems`.
import { renderToStaticMarkup } from 'react-dom/server';
import { DIAGNOSIS_FOCUS_MAX } from '../api/warroom';
import { configureWarRoomUi, warRoomHost } from '../host';
import { READ_ONLY_HINT } from '../lib/readOnly';
import { CategoryOverrideControl } from './CategoryOverrideControl';
import { ResolveControl } from './ResolveControl';
import { SeverityControl } from './SeverityControl';
import { StageControl } from './StageControl';
import {
  START_FOCUS_PLACEHOLDER,
  StartInvestigation,
  StartInvestigationButton,
  WarRoomHeader,
  headerMenuItems,
  startInput,
} from './WarRoomHeader';

const RAW_UUID = '018f9c2a-1b3d-7e4f-9a2b-1c2d3e4f5a6b';

const baseProps = {
  slug: 'acme',
  displayId: 'Acme 42',
  investigation: 'idle' as const,
  onStart: () => undefined,
  onShareAgent: () => undefined,
  onShareIncident: () => undefined,
  onConnectAssistant: () => undefined,
};

const count = (html: string, needle: string): number => html.split(needle).length - 1;

describe('WarRoomHeader (incident-scoped controls)', () => {
  it('renders the human-readable incident id and no raw uuid', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Acme 42');
    expect(html).not.toContain(RAW_UUID);
    // no truncated-uuid pattern either
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  });

  it('renders a skeleton, never a fallback string, while the id has not loaded', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} displayId={null} />);
    expect(html).toContain('wr-title-skeleton');
    expect(html).not.toContain('>Incident<');
  });

  it('hosts severity and stage in one state pill and the elapsed clock beside it (FR-014)', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} severity="sev2" status="open" stage="triggered" openedAt={new Date().toISOString()} />,
    );
    expect(html).toContain('data-testid="state-pill"');
    expect(html).toContain('SEV2');
    expect(html).toContain('Triggered');
    expect(html).toContain('aria-label="Elapsed"');
    expect(html).toContain('role="timer"');
    expect(html.indexOf('state-pill')).toBeLessThan(html.indexOf('role="timer"'));
  });

  it('has no Share menu, no raw status pill, no LIVE word and no separate stage or severity chip', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} severity="sev2" status="open" stage="triggered" openedAt={new Date().toISOString()} />,
    );
    expect(html).not.toContain('Share ▾');
    expect(html).not.toContain('wr-status-pill');
    expect(html).not.toContain('wr-live"');
    expect(html).not.toContain('LIVE');
    expect(html).not.toContain('wr-stage');
  });

  it("links back to the organization's incident list — the Incidents tab, not Overview", () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Incidents');
    expect(html).toContain('/?org=1&amp;slug=acme&amp;tab=incidents');
  });

  it('shows Start investigation once, as the only filled button', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} resolveSlot={<button className="ds-btn ds-btn--outline">Resolve</button>} />);
    expect(count(html, 'Start investigation')).toBe(1);
    expect(count(html, 'ds-btn--primary')).toBe(1);
    expect(count(html, 'Resolve')).toBe(1);
  });

  it('shows a run in progress as a status, not a button (design revision 2026-09-03)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="running" />);
    expect(html).toContain('Agent investigating');
    expect(html).toContain('wr-investigation');
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('ds-btn--primary');
  });

  it('shows a concluded run as muted text and a run that gave up as a status, with the retry in the menu', () => {
    const done = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="concluded" />);
    expect(done).toContain('Investigation complete');
    expect(done).not.toContain('Start investigation');
    const gaveup = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="gaveup" />);
    expect(gaveup).toContain('No root cause found');
    expect(gaveup).not.toContain('ds-btn--primary');
    const items = (canRetry: boolean) =>
      headerMenuItems({ canRetry, onStart: () => undefined, onShareIncident: () => undefined, onShareAgent: () => undefined, onConnectAssistant: () => undefined });
    expect(items(true).map((i) => i.id)).toEqual(['investigate-again', 'share', 'share-agent', 'connect-assistant']);
    expect(items(true)[1].separatorBefore).toBe(true);
    expect(items(false).map((i) => i.id)).toEqual(['share', 'share-agent', 'connect-assistant']);
    expect(items(false)[0].separatorBefore).toBe(false);
  });

  it('offers nothing to start on an archived room', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} archived status="archived" />);
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('ds-btn--primary');
  });

  it('puts the share actions behind a labelled ⋯ menu button', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('aria-label="More actions"');
    expect(html).toContain('aria-haspopup="menu"');
    const labels = headerMenuItems({ canRetry: false, onStart: () => undefined, onShareIncident: () => undefined, onShareAgent: () => undefined, onConnectAssistant: () => undefined }).map((i) => i.label);
    expect(labels).toEqual(['Share', 'Share with agent', 'Connect an assistant']);
  });

  it('places the resolve control after the timer and the start button, before the menu', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} status="open" openedAt={new Date().toISOString()} resolveSlot={<i>RESOLVE</i>} />,
    );
    expect(html.indexOf('role="timer"')).toBeLessThan(html.indexOf('RESOLVE'));
    expect(html.indexOf('RESOLVE')).toBeLessThan(html.indexOf('Start investigation'));
    expect(html.indexOf('Start investigation')).toBeLessThan(html.indexOf('aria-label="More actions"'));
  });

  it('badges self-monitoring incidents distinct from customer incidents (FR-015)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} selfMonitoring />);
    expect(html).toContain('Self-monitoring');
  });

  it('does not badge an ordinary customer incident', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('Self-monitoring');
  });
});

// A resolved room reads as resolved and offers no stage (the "→ Converging on a resolved room" bug).
describe('WarRoomHeader — an ended room', () => {
  it('shows the status in the pill, not the stage', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} severity="sev2" status="resolved" stage="triggered" live={false} />);
    expect(html).toContain('Resolved');
    expect(html).not.toContain('Triggered');
    expect(html).not.toContain('wr-state-dot');
  });

  it('keeps the live dot only while the room is live', () => {
    expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} status="open" live />)).toContain('wr-state-dot');
    expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} status="open" live={false} />)).not.toContain('wr-state-dot');
  });
});

// 2026-09-28 (room copy and declare): the room says what the incident is and
// how bad, instead of an untitled id with no severity.
describe('WarRoomHeader — title and severity', () => {
  it('shows the incident name beside its id, with the description as hover text', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} title="Checkout errors" description="5xx on /pay since 14:02" />,
    );
    expect(html).toContain('Acme 42');
    expect(html).toContain('Checkout errors');
    expect(html).toContain('title="Acme 42 · Checkout errors · 5xx on /pay since 14:02"');
    // A name a person typed is content, not chrome.
    expect(html).toMatch(/class="wr-title-name" data-content=""/);
  });

  it('an untitled incident shows only its id', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} title={null} />);
    expect(html).not.toContain('wr-title-name');
  });

  it('shows a trigger proposal AS a proposal while nobody has set a severity', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} severity={null} proposedSeverity="sev3" proposedSeverityBasis="datadog priority=P3" stage="triggered" />,
    );
    expect(html).toContain('SEV3 proposed');
    expect(html).toContain('wr-state-sev--proposed');
    expect(html).toContain('<span class="wr-state-word">Triggered</span>');
    expect(html).toContain('datadog priority=P3');
  });

  // PR review: the hover names what opened the room, and claims no alert when
  // the room came from somewhere else.
  it("words a proposal's hover by the source that opened the room", () => {
    const datadog = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        severity={null}
        proposedSeverity="sev2"
        proposedSeverityBasis="datadog priority=P2"
        proposedSeveritySource="datadog"
      />,
    );
    expect(datadog).toContain('Proposed SEV2 by the Datadog alert that opened this room (datadog priority=P2)');
    const local = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} severity={null} proposedSeverity="sev4" proposedSeveritySource="edge-investigation" />,
    );
    expect(local).toContain('when a teammate&#x27;s local investigation opened this room');
    expect(local).not.toContain('alert');
  });

  it('the severity of record wins over a proposal', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} severity="sev1" proposedSeverity="sev3" />);
    expect(html).toContain('SEV1');
    expect(html).not.toContain('proposed');
    expect(html).not.toContain('SEV3');
  });

  it('says there is no severity when there is neither', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('No severity');
    expect(html).not.toContain('SEV');
  });

  it('the controls live in the pill popover, in their list layout', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        severity="sev2"
        statePillDefaultOpen
        severitySlot={<i>SEVCTL</i>}
        stageSlot={<i>STAGECTL</i>}
        categorySlot={<i>CATEGORYCTL</i>}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Incident state"');
    expect(html.indexOf('SEVCTL')).toBeLessThan(html.indexOf('STAGECTL'));
    expect(html.indexOf('STAGECTL')).toBeLessThan(html.indexOf('CATEGORYCTL'));
  });
});

// 639-incident-classification, reworked: "Unclassified" is no longer a chip. A
// classification shows beside the pill only on a wide header; the control is in the popover.
describe('WarRoomHeader — classification (639-incident-classification)', () => {
  it('shows no "Unclassified" chip, and no Classify button in the row', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('Unclassified');
    expect(html).not.toContain('Classify');
  });

  it('renders the "Suggested: " prefix for an unconfirmed category on a wide header', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="app" categoryConfirmed={false} />);
    expect(html).toContain('Suggested: Application');
  });

  it('renders the confirmed label with no prefix once categoryConfirmed is true', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="security" categoryConfirmed />);
    expect(html).toContain('Security');
    expect(html).not.toContain('Suggested');
  });

  // Spec 639 FR-009: the classification is visible wherever severity and status are. At 828 to 999 px
  // (the room beside an expanded rail) it is one short word, so the one-row header keeps its room.
  it('shows one short word at 828 to 999 px, where the full words do not fit', () => {
    for (const width of [828, 900, 999]) {
      const confirmed = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="infra" categoryConfirmed width={width} />);
      expect(confirmed).toContain('data-density="full"');
      expect(confirmed).toContain('Infra');
      expect(confirmed).not.toContain('Infrastructure');
      expect(confirmed).not.toContain('Suggested');
    }
    const security = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="security" categoryConfirmed width={900} />);
    expect(security).toContain('ds-badge--danger');
  });

  it('marks a suggestion at that width with a "?" and says "Suggested:" to assistive technology', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="app" categoryConfirmed={false} width={900} />);
    expect(html).toContain('wr-cat-sr">Suggested: </span>');
    expect(html).toMatch(/App<span aria-hidden="true">\?<\/span>/);
    expect(html).toContain('Auto-suggested from the trigger source');
    expect(html).not.toContain('Suggested: Application');
  });

  it('puts the chip beside the pill, after the timer, in the same row', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} category="app" categoryConfirmed width={900} openedAt={new Date().toISOString()} />,
    );
    expect(html.indexOf('state-pill')).toBeLessThan(html.indexOf('role="timer"'));
    expect(html.indexOf('role="timer"')).toBeLessThan(html.indexOf('ds-badge'));
    expect(html.indexOf('ds-badge')).toBeLessThan(html.indexOf('wr-header-right'));
  });

  it('leaves the chip out below 828 px, where the popover carries the classification', () => {
    for (const width of [827, 760, 390]) {
      const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} category="app" categoryConfirmed width={width} />);
      expect(html).not.toContain('ds-badge');
      expect(html).not.toContain('Application');
    }
  });

  it('draws no chip when there is no classification, at any width', () => {
    for (const width of [1200, 900, 760, 390]) {
      expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} width={width} />)).not.toContain('ds-badge');
    }
  });
});

// 2026-09-13 (operator directive): the header carries NO presence discs and NO
// microphone — who is in the room, who is speaking and the voice control all
// live on the roster line at the top of the chat (CrewFilter), once.
describe('WarRoomHeader — no presence or voice chrome', () => {
  it('renders neither an avatar stack nor a mic control', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('wr-header-presence');
    expect(html).not.toContain('wr-mic');
    expect(html).not.toContain('🎙');
  });
});

// Task #251 — "a pending vote is visible from anywhere in the war room". The
// vetting and staging panels live inside the canvas column, which scrolls; the
// header does not. This badge is what makes a pending vote reachable without
// having found the panel first.
describe('WarRoomHeader — "votes needed" badge', () => {
  it('renders the count when something is waiting on this viewer', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={3} onOpenAttention={() => undefined} />,
    );
    expect(html).toContain('3 waiting on you');
    expect(html).toContain('wr-votes-needed');
  });

  it('keeps the count and drops the words on a header with no room to spare', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={3} onOpenAttention={() => undefined} width={900} />,
    );
    expect(html).toContain('aria-label="3 items waiting on you"');
    expect(html).not.toContain('3 waiting on you');
    expect(html).toMatch(/⚠<\/span> 3<\/button>/);
  });

  it('renders nothing at all when nothing is waiting', () => {
    // A permanent "0 votes needed" chip is furniture, not a notification.
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} votesNeeded={0} />);
    expect(html).not.toContain('waiting on you');
    expect(html).not.toContain('wr-votes-needed');
  });

  it('is absent by default, so every existing caller is unchanged', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('wr-votes-needed');
  });

  it('never renders for a negative or non-finite count', () => {
    for (const count of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} votesNeeded={count} />);
      expect(html).not.toContain('wr-votes-needed');
    }
  });

  it('caps the rendered count so the header cannot be reflowed by a big number', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={1234} onOpenAttention={() => undefined} />,
    );
    expect(html).toContain('99+ waiting on you');
    expect(html).not.toContain('1234');
  });

  it('carries an accessible label that says what is waiting, singular and plural', () => {
    const one = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={1} onOpenAttention={() => undefined} />,
    );
    expect(one).toContain('1 item waiting on you');
    const many = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={2} onOpenAttention={() => undefined} />,
    );
    expect(many).toContain('2 items waiting on you');
  });

  it('is disabled rather than falsely clickable when no handler is wired', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} votesNeeded={2} />);
    expect(html).toMatch(/<button[^>]*class="wr-votes-needed"[^>]*disabled/);
  });

  it('renders no raw uuid, same guardrail as the rest of the header', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} votesNeeded={5} onOpenAttention={() => undefined} />,
    );
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  });
});

// specs/20261018-ui-overhaul (R4, senior review 17): the row gives things up by width.
describe('WarRoomHeader — density by width', () => {
  const openedAt = new Date().toISOString();

  it('keeps the whole row at 828 px: back as an arrow, timer in the row, Start and Resolve visible', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} width={828} openedAt={openedAt} resolveSlot={<i>RESOLVE</i>} />,
    );
    expect(html).toContain('data-density="full"');
    expect(html).toContain('aria-label="Incidents"');
    expect(html).not.toContain('← Incidents');
    expect(html).toContain('role="timer"');
    expect(html).toContain('RESOLVE');
    expect(html).toContain('Start investigation');
  });

  it('moves the timer into the pill popover from 720 to 827 px', () => {
    const closed = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={760} openedAt={openedAt} />);
    expect(closed).toContain('data-density="compact"');
    expect(closed).not.toContain('role="timer"');
    const open = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={760} openedAt={openedAt} statePillDefaultOpen />);
    expect(open).toContain('role="timer"');
    expect(open).toContain('Elapsed');
  });

  it('keeps Start as a visible button on a phone while the room is idle, with Resolve first in the pill popover', () => {
    const closed = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} width={390} openedAt={openedAt} votesNeeded={2} selfMonitoring resolveSlot={<i>RESOLVE</i>} />,
    );
    expect(closed).toContain('data-density="phone"');
    // The row's one action: a short "Start" whose accessible name is the full one (FR-015).
    expect(closed).toContain('ds-btn--primary');
    expect(closed).toMatch(/aria-label="Start investigation"[^>]*><span class="wr-act-label">Start</);
    expect(count(closed, '>Start<')).toBe(1);
    // Resolve is in the popover, not also in the row; the rest of the row stays bare.
    expect(closed).not.toContain('RESOLVE');
    expect(closed).not.toContain('wr-votes-needed');
    expect(closed).not.toContain('role="timer"');
    expect(closed).not.toContain('Self-monitoring');
    const open = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} width={390} openedAt={openedAt} selfMonitoring resolveSlot={<i>RESOLVE</i>} statePillDefaultOpen />,
    );
    expect(count(open, 'RESOLVE')).toBe(1);
    expect(open).toContain('role="timer"');
    expect(open).toContain('Self-monitoring');
    // Resolve comes first in the popover, where it needs no scrolling.
    const popover = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} width={390} openedAt={openedAt} resolveSlot={<i>RESOLVE</i>} severitySlot={<i>SEVCTL</i>} statePillDefaultOpen />,
    );
    expect(popover.indexOf('RESOLVE')).toBeLessThan(popover.indexOf('SEVCTL'));
  });

  it('puts Resolve in the phone row once Start is gone (running, concluded), never in the popover as well', () => {
    for (const investigation of ['running', 'concluded', 'gaveup'] as const) {
      const closed = renderToStaticMarkup(
        <WarRoomHeader {...baseProps} width={390} investigation={investigation} status="open" resolveSlot={<i>RESOLVE</i>} />,
      );
      expect(count(closed, 'RESOLVE')).toBe(1);
      expect(closed).not.toContain('Start investigation');
      expect(closed).not.toContain('ds-btn--primary');
      // The status words need room the row does not have; the chat's run row carries them.
      expect(closed).not.toContain('wr-investigation');
      const open = renderToStaticMarkup(
        <WarRoomHeader {...baseProps} width={390} investigation={investigation} status="open" resolveSlot={<i>RESOLVE</i>} statePillDefaultOpen />,
      );
      expect(count(open, 'RESOLVE')).toBe(1);
    }
    // The row slot comes before the menu.
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} width={390} investigation="running" status="open" resolveSlot={<i>RESOLVE</i>} />,
    );
    expect(html.indexOf('RESOLVE')).toBeLessThan(html.indexOf('aria-label="More actions"'));
  });

  it('shows a compact pill on a phone: a dot and the short severity, with the whole state kept in its name and popover', () => {
    const phone = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={390} proposedSeverity="sev3" status="open" stage="triggered" />);
    expect(phone).toContain('wr-state-pill--compact');
    expect(phone).toContain('ds-dot');
    expect(phone).toMatch(/data-testid="severity-chip"[^>]*aria-hidden="true">SEV3</);
    // The words the row has no room for are not in the face (the face is aria-hidden), only in the name.
    expect(phone).not.toMatch(/aria-hidden="true">SEV3 proposed</);
    expect(phone).not.toContain('class="wr-state-word"');
    expect(phone).toContain('<span class="wr-state-sr">Live, SEV3 proposed · Triggered</span>');
    const open = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={390} proposedSeverity="sev3" status="open" stage="triggered" statePillDefaultOpen />);
    expect(open).toContain('data-testid="state-full"');
    expect(open.split('SEV3 proposed · Triggered').length - 1).toBe(2); // the name and the first line of the popover
    // Wide and full rows keep the whole face.
    for (const width of [828, 1200]) {
      const wide = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={width} proposedSeverity="sev3" status="open" stage="triggered" />);
      expect(wide).not.toContain('wr-state-pill--compact');
      expect(wide).toContain('SEV3 proposed');
      expect(wide).toContain('class="wr-state-word"');
    }
  });

  it('an ended room keeps its status in the compact pill, since that is a state and not a stage', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} width={390} severity="sev2" status="resolved" />);
    expect(html).toMatch(/class="wr-state-word" aria-hidden="true">Resolved</);
    expect(html).toContain('SEV2 · Resolved');
  });

  it('swaps the row action for an icon where there is no room: under 380 px, or under 420 once ended', () => {
    const tight = (width: number, extra: object = {}): string =>
      renderToStaticMarkup(<WarRoomHeader {...baseProps} width={width} status="open" resolveSlot={<i>RESOLVE</i>} {...extra} />);
    // Start keeps its words in the DOM (visually hidden when tight) and gains the icon.
    expect(tight(360)).toContain('data-tight="true"');
    expect(tight(360)).toContain('class="wr-act-icon" aria-hidden="true">▶<');
    expect(tight(360)).toMatch(/aria-label="Start investigation"/);
    expect(tight(379)).toContain('data-tight="true"');
    expect(tight(390)).not.toContain('data-tight');
    expect(tight(400, { status: 'resolved' })).toContain('data-tight="true"');
    expect(tight(430, { status: 'resolved' })).not.toContain('data-tight');
    // Wider rows never use it, nor does an unmeasured header.
    expect(tight(760)).not.toContain('data-tight');
    expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} />)).not.toContain('data-tight');
  });

  it('never repeats Start investigation in the menu on any width', () => {
    const labels = headerMenuItems({ canRetry: true, onStart: () => undefined, onShareIncident: () => undefined, onShareAgent: () => undefined, onConnectAssistant: () => undefined }).map((i) => i.label);
    expect(labels).not.toContain('Start investigation');
  });

  it('treats an unmeasured header as the widest', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('data-density="wide"');
    expect(html).toContain('← Incidents');
  });
});

// 20260921-101054-war-room-chat-context (T049, FR-027): "what do you
// suspect?" — Start investigation opens its optional line in a popover (T037),
// never inline in the row; Enter or Start starts, with the focus when one was
// typed and immediately without one when the field is empty.
describe('StartInvestigationButton — the suspicion line (FR-027)', () => {
  it('is one primary button before the first press, with no field', () => {
    const html = renderToStaticMarkup(<StartInvestigationButton onStart={() => undefined} label="Start investigation" />);
    expect(html).toContain('ds-btn--primary');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('wr-start-focus');
    expect(html).not.toContain(START_FOCUS_PLACEHOLDER);
  });

  it('shows the optional field in a popover once open, capped at the focus limit, with a button that is not another "Start investigation"', () => {
    const html = renderToStaticMarkup(<StartInvestigationButton onStart={() => undefined} label="Start investigation" defaultOpen />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('data-testid="start-investigation"');
    expect(html).toContain(`placeholder="${START_FOCUS_PLACEHOLDER}"`);
    expect(html).toContain('What do you suspect? (optional)');
    expect(html).toContain(`maxLength="${DIAGNOSIS_FOCUS_MAX}"`);
    expect(count(html, 'Start investigation')).toBe(2); // the trigger's label and the dialog's name
    expect(html).toContain('>Start</button>');
    // The web app styles every submit button as its big primary pill, so none is used.
    expect(html).not.toContain('type="submit"');
    // An empty field: the button starts immediately, as before the feature.
    expect(html).toContain('title="Start now"');
  });

  it('the header renders the closed control for idle', () => {
    const idle = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(idle).toContain('Start investigation');
    expect(idle).not.toContain('wr-start-focus');
  });

  it('startInput carries a trimmed focus and nothing for an empty one', () => {
    expect(startInput('  the 13:58   deploy ')).toEqual({ focus: 'the 13:58 deploy' });
    expect(startInput('   ')).toBeUndefined();
    expect(startInput('x'.repeat(900))?.focus).toHaveLength(DIAGNOSIS_FOCUS_MAX);
  });

  it('a pre-feature () => void handler still fits the prop', () => {
    const noArgs = (): void => undefined;
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} onStart={noArgs} />);
    expect(html).toContain('Start investigation');
  });
});

// The canvas empty state still renders the inline form until T038 removes that duplicate.
describe('StartInvestigation (inline form, kept for the canvas empty state)', () => {
  it('is one button before the first press, with no field', () => {
    const html = renderToStaticMarkup(<StartInvestigation onStart={() => undefined} variant="primary" label="▶ Start investigation" />);
    expect(html).toContain('Start investigation');
    expect(html).not.toContain('wr-start-focus');
  });

  it('shows the optional field and the start button once open', () => {
    const html = renderToStaticMarkup(<StartInvestigation onStart={() => undefined} variant="primary" label="▶ Start investigation" defaultOpen />);
    expect(html).toContain('data-testid="start-investigation"');
    expect(html).toContain(`placeholder="${START_FOCUS_PLACEHOLDER}"`);
    expect(html).toContain('aria-label="What do you suspect? (optional)"');
    expect(html).toContain('title="Start now"');
  });
});

// 20260921-101054-war-room-chat-context (T021, FR-011, research R18): the
// header is a shrinkable flex item of the fixed-height `.wr-root` column with
// only a `min-height`, so when its controls wrap to a second line the box
// shrinks back and that line paints under the chat panel. `flex: none` is the
// fix; T037 adds that the row never wraps. This reads the stylesheet from disk
// so a refactor cannot drop either quietly.
describe('WarRoomHeader stylesheet (FR-011, FR-014)', () => {
  const css = (): string => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    return fs.readFileSync(path.join(__dirname, 'warroom.css'), 'utf8');
  };

  it('.wr-header is not a shrinkable flex item', () => {
    const m = /\.wr-header\s*\{([^}]*)\}/.exec(css());
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/flex:\s*none/);
  });

  it('.wr-header is one row: it does not wrap', () => {
    const m = /\.wr-header\s*\{([^}]*)\}/.exec(css());
    expect(m![1]).toMatch(/flex-wrap:\s*nowrap/);
  });

  it('a phone row never clips its controls: they keep their size and the title is what shrinks', () => {
    const sheet = css();
    const title = /\.wr-header\[data-density='phone'\] \.wr-title\s*\{([^}]*)\}/.exec(sheet);
    expect(title).not.toBeNull();
    expect(title![1]).toMatch(/flex:\s*1 1 0/);
    expect(title![1]).toMatch(/min-width:\s*0/);
    const fixed = /\.wr-header\[data-density='phone'\] > :not\(\.wr-title\),\s*\.wr-header\[data-density='phone'\] \.wr-header-right > \*\s*\{([^}]*)\}/.exec(sheet);
    expect(fixed).not.toBeNull();
    expect(fixed![1]).toMatch(/flex:\s*0 0 auto/);
    // The tight row shows the icon and hides the word from the eye only.
    expect(sheet).toMatch(/\.wr-header\[data-tight='true'\] \.wr-act-icon\s*\{\s*display:\s*inline/);
    expect(sheet).toMatch(/\.wr-header\[data-tight='true'\] \.wr-act-label\s*\{[^}]*clip:/);
  });
});

// landfalls-ai/landfall#2408: a viewer reads the room header and changes nothing in it. The state
// controls stay in view disabled (see their own tests); this is what the header itself does.
describe('WarRoomHeader for a viewer who may not write', () => {
  const noop = (): void => undefined;
  const controls = {
    severitySlot: <SeverityControl layout="list" severity="sev2" onSetSeverity={noop} readOnly />,
    stageSlot: <StageControl layout="list" stage="triggered" onAdvance={noop} readOnly />,
    categorySlot: <CategoryOverrideControl layout="list" category="app" confirmed onSetCategory={noop} readOnly />,
    resolveSlot: <ResolveControl status="open" onResolve={noop} onReopen={noop} readOnly />,
  };
  const open = (readOnly: boolean) =>
    renderToStaticMarkup(<WarRoomHeader {...baseProps} {...controls} readOnly={readOnly} severity="sev2" status="open" stage="triggered" statePillDefaultOpen />);
  const buttons = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

  it('offers no Start investigation, even in an idle room', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} readOnly />);
    expect(html).not.toContain('Start investigation');
    expect(html).not.toContain('wr-start');
  });

  it('a member who may write still gets Start investigation', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} readOnly={false} />);
    expect(html).toContain('Start investigation');
  });

  it('keeps only Connect an assistant in the menu: no Share, no Share with agent, no Investigate again', () => {
    const items = headerMenuItems({
      canRetry: true,
      onStart: noop,
      onShareIncident: noop,
      onShareAgent: noop,
      onConnectAssistant: noop,
      readOnly: true,
    });
    expect(items.map((i) => i.label)).toEqual(['Connect an assistant']);
    const writer = headerMenuItems({ canRetry: true, onStart: noop, onShareIncident: noop, onShareAgent: noop, onConnectAssistant: noop });
    expect(writer.map((i) => i.label)).toEqual(['Investigate again', 'Share', 'Share with agent', 'Connect an assistant']);
  });

  it('offers no Investigate again after a run, since the menu is the only place it was', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} readOnly investigation="gaveup" />);
    expect(html).not.toContain('Investigate again');
  });

  it('leads the state popover with a read-only line and an InfoTip that says why', () => {
    const html = open(true);
    expect(html).toContain('data-testid="state-read-only"');
    expect(html).toContain('Read only');
    expect(html).toContain('aria-label="Why these are off"');
    expect(html.indexOf('state-read-only')).toBeLessThan(html.indexOf('Incident severity'));
  });

  it('shows severity, stage, classification and Resolve disabled, each with the reason', () => {
    const html = open(true);
    // 4 severity levels, 4 stages, 3 classes, the Resolve button; the pill, the InfoTip and the menu are not controls.
    const disabled = buttons(html).filter((b) => b.includes('disabled=""'));
    expect(disabled).toHaveLength(12);
    for (const b of disabled) expect(b).toContain(`title="${READ_ONLY_HINT}"`);
    // Nothing the person could press that changes the room.
    const enabled = buttons(html).filter((b) => !b.includes('disabled=""'));
    for (const b of enabled) {
      expect(b).not.toContain('wr-pick');
      expect(b).not.toContain('Mark this incident resolved');
    }
  });

  it('a member who may write has no read-only line and enabled controls', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        severity="sev2"
        status="open"
        stage="triggered"
        statePillDefaultOpen
        severitySlot={<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />}
        resolveSlot={<ResolveControl status="open" onResolve={noop} onReopen={noop} />}
      />,
    );
    expect(html).not.toContain('state-read-only');
    expect(html).not.toContain(READ_ONLY_HINT);
  });

  it('with no prop it follows the host: canWrite false reads as read only', () => {
    const host = warRoomHost();
    configureWarRoomUi({ ...host, canWrite: false });
    try {
      expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} />)).not.toContain('Start investigation');
    } finally {
      configureWarRoomUi(host);
    }
    expect(renderToStaticMarkup(<WarRoomHeader {...baseProps} />)).toContain('Start investigation');
  });
});
