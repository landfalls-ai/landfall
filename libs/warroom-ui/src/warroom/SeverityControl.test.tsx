// 2026-09-28 (room copy and declare): the header's severity chip is also the
// control that sets it. Rendered to a static string (no jsdom in this repo).
import { renderToStaticMarkup } from 'react-dom/server';
import { READ_ONLY_HINT } from '../lib/readOnly';
import { SeverityControl } from './SeverityControl';

const noop = (): void => undefined;

describe('<SeverityControl>', () => {
  it('a decided severity reads as the level, in its tone', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev1" onSetSeverity={noop} />);
    expect(html).toContain('>SEV1<');
    expect(html).toContain('ds-badge--danger');
    expect(html).not.toContain('proposed');
    expect(html).toContain('aria-haspopup="menu"');
  });

  it("a trigger's proposal reads as a proposal, never as the decided value", () => {
    const html = renderToStaticMarkup(
      <SeverityControl severity={null} proposedSeverity="sev2" proposedBasis="datadog priority=P2" onSetSeverity={noop} />,
    );
    expect(html).toContain('SEV2 proposed');
    expect(html).toContain('wr-severity-chip--proposed');
    expect(html).toContain('data-proposed="true"');
    expect(html).toContain('datadog priority=P2');
    expect(html).not.toContain('ds-badge--warning');
  });

  // PR review: the hover says where a proposal came from, by the source that
  // opened the room, never "from the alert" for a room no alert opened.
  it("names the proposal's source in the hover, and no alert when there is none", () => {
    const html = renderToStaticMarkup(
      <SeverityControl
        severity={null}
        proposedSeverity="sev2"
        proposedBasis="pagerduty urgency=high"
        proposedSource="pagerduty"
        onSetSeverity={noop}
      />,
    );
    expect(html).toContain('Proposed SEV2 by the PagerDuty alert that opened this room (pagerduty urgency=high)');
    const heartbeat = renderToStaticMarkup(
      <SeverityControl severity={null} proposedSeverity="sev3" proposedSource="heartbeat" onSetSeverity={noop} />,
    );
    expect(heartbeat).toContain('Proposed SEV3 when a heartbeat check went quiet');
    const unknown = renderToStaticMarkup(<SeverityControl severity={null} proposedSeverity="sev3" onSetSeverity={noop} />);
    expect(unknown).toContain('Proposed SEV3. Nobody has set a severity yet.');
    expect(unknown).not.toContain('alert');
  });

  it('with neither, it offers to set one', () => {
    const html = renderToStaticMarkup(<SeverityControl severity={null} onSetSeverity={noop} />);
    expect(html).toContain('Set severity');
    expect(html).toContain('wr-severity-chip--unset');
  });

  it('the level menu is closed until the chip is clicked', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev3" onSetSeverity={noop} />);
    expect(html).not.toContain('menuitem');
  });

  it('an archived room shows the chip with no control, and nothing when there is no severity', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev2" archived onSetSeverity={noop} />);
    expect(html).toContain('SEV2');
    expect(html).not.toContain('<button');
    expect(renderToStaticMarkup(<SeverityControl severity={null} archived onSetSeverity={noop} />)).toBe('');
  });

  it('shows a conflict error verbatim and says it is saving while pending', () => {
    const err = renderToStaticMarkup(
      <SeverityControl severity="sev2" error="changed by someone else, refreshed" onSetSeverity={noop} />,
    );
    expect(err).toContain('changed by someone else, refreshed');
    const pending = renderToStaticMarkup(<SeverityControl severity="sev2" pending onSetSeverity={noop} />);
    expect(pending).toContain('Saving…');
    expect(pending).toContain('disabled');
  });
});

// specs/20261018-ui-overhaul (T036): the state pill's popover shows the four levels as a list.
describe('<SeverityControl layout="list">', () => {
  it('lists the four levels with no chip and no menu to open', () => {
    const html = renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Incident severity"');
    for (const level of ['SEV1', 'SEV2', 'SEV3', 'SEV4']) expect(html).toContain(`<b>${level}</b>`);
    expect(html).not.toContain('aria-haspopup');
    expect(html).not.toContain('severity-chip');
  });

  it('marks the current level, disabled, and offers the other three', () => {
    const html = renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />);
    expect(html).toContain('Major · current');
    expect(html).toMatch(/aria-current="true"/);
    expect(html.split('disabled').length - 1).toBe(1);
  });

  it("marks a trigger's proposal as proposed while nobody has set a severity", () => {
    const html = renderToStaticMarkup(
      <SeverityControl layout="list" severity={null} proposedSeverity="sev3" proposedBasis="datadog priority=P3" onSetSeverity={noop} />,
    );
    expect(html).toContain('Minor · proposed');
    expect(html).toContain('datadog priority=P3');
  });

  it('shows a conflict error verbatim and "Saving…" while pending, and nothing for an archived room', () => {
    const err = renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" error="changed by someone else, refreshed" onSetSeverity={noop} />);
    expect(err).toContain('changed by someone else, refreshed');
    expect(renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" pending onSetSeverity={noop} />)).toContain('Saving…');
    expect(renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" archived onSetSeverity={noop} />)).toBe('');
  });
});

// landfalls-ai/landfall#2408: a viewer reads the severity and cannot change it. The levels stay in
// view, disabled, and a hover says why.
describe('<SeverityControl> read-only', () => {
  const buttons = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

  it('list layout: all four levels stay in view, disabled, each with the reason', () => {
    const html = renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} readOnly />);
    expect(buttons(html)).toHaveLength(4);
    for (const b of buttons(html)) {
      expect(b).toContain('disabled=""');
      expect(b).toContain(`title="${READ_ONLY_HINT}"`);
    }
  });

  it('chip layout: the chip still reads the severity, disabled, with the reason', () => {
    const html = renderToStaticMarkup(<SeverityControl severity="sev1" onSetSeverity={noop} readOnly />);
    expect(html).toContain('>SEV1<');
    const [chip] = buttons(html);
    expect(chip).toContain('disabled=""');
    expect(chip).toContain(`title="${READ_ONLY_HINT}"`);
  });

  it('a member who may write gets enabled levels, so the assertions above mean something', () => {
    const html = renderToStaticMarkup(<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />);
    const enabled = buttons(html).filter((b) => !b.includes('disabled'));
    expect(enabled).toHaveLength(3);
    expect(html).not.toContain(READ_ONLY_HINT);
  });
});
