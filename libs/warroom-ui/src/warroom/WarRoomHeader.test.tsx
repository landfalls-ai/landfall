// Feature 048 — the incident header is now the home for everything
// incident-scoped (severity/status/elapsed/Share/Voice/Start), since account
// chrome moved to the persistent `AppRail` and the side menu that used to
// hold these is deleted. Rendered to a static string (no jsdom needed).
import { renderToStaticMarkup } from 'react-dom/server';
import { DIAGNOSIS_FOCUS_MAX } from '../api/warroom';
import { START_FOCUS_PLACEHOLDER, StartInvestigation, WarRoomHeader, startInput } from './WarRoomHeader';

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

  it('hosts the incident-scoped controls that used to live in the deleted side menu', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        severity="sev2"
        status="open"
        openedAt={new Date().toISOString()}
      />,
    );
    expect(html).toContain('SEV2');
    expect(html).toContain('open');
    expect(html).toContain('Elapsed');
    expect(html).toContain('Share ▾');
    expect(html).toContain('Start investigation');
  });

  it("links back to the organization's incident list — the Incidents tab, not Overview", () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Incidents');
    expect(html).toContain('/?org=1&amp;slug=acme&amp;tab=incidents');
  });

  it('shows a run in progress as a status, not a button (design revision 2026-09-03)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="running" />);
    expect(html).toContain('Agent investigating');
    expect(html).toContain('wr-investigation');
    expect(html).not.toContain('Start investigation');
  });

  it('shows a concluded run as muted text and a gave-up run as the retry', () => {
    const done = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="concluded" />);
    expect(done).toContain('Investigation complete');
    expect(done).not.toContain('Start investigation');
    const gaveup = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="gaveup" />);
    expect(gaveup).toContain('Investigate again');
  });

  it('places the stage control beside the status and the resolve control last', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        status="open"
        stageSlot={<i>STAGE</i>}
        resolveSlot={<i>RESOLVE</i>}
      />,
    );
    expect(html.indexOf('open')).toBeLessThan(html.indexOf('STAGE'));
    expect(html.indexOf('Share ▾')).toBeLessThan(html.indexOf('RESOLVE'));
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

// 2026-09-28 (room copy and declare): the room says what the incident is and
// how bad, instead of an untitled id with no severity.
describe('WarRoomHeader — title and severity chip', () => {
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
      <WarRoomHeader {...baseProps} severity={null} proposedSeverity="sev2" proposedSeverityBasis="datadog priority=P2" />,
    );
    expect(html).toContain('SEV2 proposed');
    expect(html).toContain('wr-severity-chip--proposed');
    expect(html).toContain('datadog priority=P2');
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

  it('shows no chip when there is neither', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).not.toContain('severity-chip');
  });

  it('a severitySlot replaces the static chip', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} severity="sev2" severitySlot={<i>SEVCTL</i>} />);
    expect(html).toContain('SEVCTL');
    expect(html).not.toContain('data-testid="severity-chip"');
  });
});

// 639-incident-classification (M1/FR-009/FR-010/FR-011): the classification
// badge always renders — unlike selfMonitoring/alertSource, it is never
// conditionally hidden (spec.md Acceptance Scenario 2.3).
describe('WarRoomHeader — classification badge (639-incident-classification)', () => {
  it('renders "Unclassified" by default (no category prop at all)', () => {
    const html = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(html).toContain('Unclassified');
  });

  it('renders the "Suggested: " prefix for an unconfirmed category', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} category="app" categoryConfirmed={false} />,
    );
    expect(html).toContain('Suggested: Application');
  });

  it('renders the confirmed label with no prefix once categoryConfirmed is true', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader {...baseProps} category="security" categoryConfirmed />,
    );
    expect(html).toContain('Security');
    expect(html).not.toContain('Suggested');
  });

  it('places the classification badge beside status, and categorySlot right after it', () => {
    const html = renderToStaticMarkup(
      <WarRoomHeader
        {...baseProps}
        status="open"
        category="app"
        categoryConfirmed
        categorySlot={<i>CATEGORYCTL</i>}
      />,
    );
    expect(html.indexOf('open')).toBeLessThan(html.indexOf('Application'));
    expect(html.indexOf('Application')).toBeLessThan(html.indexOf('CATEGORYCTL'));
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

// 20260921-101054-war-room-chat-context (T049, FR-027): "what do you
// suspect?" — the start control opens a small inline field on its first
// press; Enter or the button starts, with the focus when one was typed and
// immediately without one when the field is empty.
describe('StartInvestigation — the suspicion line (FR-027)', () => {
  it('is one button before the first press, with no field', () => {
    const html = renderToStaticMarkup(<StartInvestigation onStart={() => undefined} variant="primary" label="▶ Start investigation" />);
    expect(html).toContain('Start investigation');
    expect(html).not.toContain('wr-start-focus');
    expect(html).not.toContain(START_FOCUS_PLACEHOLDER);
  });

  it('shows the optional field and the start button once open, capped at the focus limit', () => {
    const html = renderToStaticMarkup(<StartInvestigation onStart={() => undefined} variant="primary" label="▶ Start investigation" defaultOpen />);
    expect(html).toContain('data-testid="start-investigation"');
    expect(html).toContain(`placeholder="${START_FOCUS_PLACEHOLDER}"`);
    expect(html).toContain('aria-label="What do you suspect? (optional)"');
    expect(html).toContain(`maxLength="${DIAGNOSIS_FOCUS_MAX}"`);
    expect(html).toContain('Start investigation');
    // An empty field: the button starts immediately, as before the feature.
    expect(html).toContain('title="Start now"');
  });

  it('the header renders the closed control for idle and the retry for gave-up', () => {
    const idle = renderToStaticMarkup(<WarRoomHeader {...baseProps} />);
    expect(idle).toContain('Start investigation');
    expect(idle).not.toContain('wr-start-focus');
    const gaveup = renderToStaticMarkup(<WarRoomHeader {...baseProps} investigation="gaveup" />);
    expect(gaveup).toContain('Investigate again');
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

// 20260921-101054-war-room-chat-context (T021, FR-011, research R18): the
// header is a shrinkable flex item of the fixed-height `.wr-root` column with
// only a `min-height`, so when its controls wrap to a second line the box
// shrinks back and that line paints under the chat panel. `flex: none` is the
// fix; this reads the stylesheet from disk so a refactor cannot drop it quietly.
describe('WarRoomHeader stylesheet (FR-011)', () => {
  it('.wr-header is not a shrinkable flex item', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    const css = fs.readFileSync(path.join(__dirname, 'warroom.css'), 'utf8');
    const m = /\.wr-header\s*\{([^}]*)\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/flex:\s*none/);
  });
});
