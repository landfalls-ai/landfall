// StatePill: the one pill that replaced the severity chip, the status word, the stage word
// with its advance button, the "Unclassified" chip and the LIVE marker
// (specs/20261018-ui-overhaul, T036). A Radix popover renders its content only when open, so
// the popover is read through `defaultOpen`.
import { renderToStaticMarkup } from 'react-dom/server';
import { CategoryOverrideControl } from './CategoryOverrideControl';
import { SeverityControl } from './SeverityControl';
import { StageControl } from './StageControl';
import { StatePill, statePillHasBody, statePillText } from './StatePill';

const noop = (): void => undefined;

describe('statePillText', () => {
  it('reads "SEV3 proposed · Triggered" for a proposal on an open incident', () => {
    const t = statePillText({ severity: null, proposedSeverity: 'sev3', status: 'open', stage: null });
    expect(t.severity).toMatchObject({ text: 'SEV3 proposed', proposed: true, tone: 'neutral' });
    expect(t.state).toBe('Triggered');
    expect(t.ended).toBe(false);
  });

  it('carries the short severity and the whole state in words for the compact pill', () => {
    const t = statePillText({ severity: null, proposedSeverity: 'sev3', status: 'open', stage: null });
    expect(t.severity?.short).toBe('SEV3');
    expect(t.full).toBe('SEV3 proposed · Triggered');
    expect(statePillText({ severity: 'sev2', status: 'resolved' }).full).toBe('SEV2 · Resolved');
    expect(statePillText({ status: 'open', stage: 'converging' }).full).toBe('No severity · Converging');
  });

  it('the severity of record wins and wears its tone', () => {
    expect(statePillText({ severity: 'sev1', proposedSeverity: 'sev3', status: 'open', stage: 'converging' })).toMatchObject({
      severity: { text: 'SEV1', tone: 'danger', proposed: false },
      state: 'Converging',
    });
    expect(statePillText({ severity: 'sev2', status: 'open', stage: 'mitigating' }).severity?.tone).toBe('warning');
  });

  it('is the status once the incident has ended, never a stage', () => {
    expect(statePillText({ severity: 'sev2', status: 'resolved', stage: 'triggered' })).toMatchObject({ state: 'Resolved', ended: true });
    expect(statePillText({ severity: null, status: 'archived', stage: 'landfall' })).toMatchObject({ state: 'Archived', ended: true, severity: null });
  });

  it('has no severity part when nobody set one and nothing proposed one', () => {
    expect(statePillText({ status: 'open' }).severity).toBeNull();
  });
});

describe('<StatePill>', () => {
  it('is a button that opens a popover, named by what it says', () => {
    const html = renderToStaticMarkup(
      <StatePill severity={null} proposedSeverity="sev3" status="open" stage="triggered" live severitySlot={<SeverityControl layout="list" severity={null} onSetSeverity={noop} />} />,
    );
    expect(html).toContain('<button');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('SEV3 proposed');
    expect(html).toContain('Triggered');
    expect(html).not.toContain('role="dialog"');
  });

  it('shows the pulsing dot, with a spoken "Live", only while live', () => {
    const live = renderToStaticMarkup(<StatePill status="open" live />);
    expect(live).toContain('wr-state-dot');
    expect(live).toContain('Live, ');
    expect(renderToStaticMarkup(<StatePill status="open" live={false} />)).not.toContain('wr-state-dot');
    expect(renderToStaticMarkup(<StatePill status="resolved" live />)).not.toContain('wr-state-dot');
  });

  it('respects reduced motion in its stylesheet', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as typeof import('node:path');
    const css = fs.readFileSync(path.join(__dirname, 'StatePill.css'), 'utf8');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*\.wr-state-dot\s*\{\s*animation:\s*none/);
  });

  it('hosts the three controls in their list layout, in one popover', () => {
    const html = renderToStaticMarkup(
      <StatePill
        severity="sev2"
        status="open"
        stage="triggered"
        defaultOpen
        severitySlot={<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />}
        stageSlot={<StageControl layout="list" stage="triggered" onAdvance={noop} />}
        categorySlot={<CategoryOverrideControl layout="list" category="app" onSetCategory={noop} />}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Incident state"');
    expect(html).toContain('data-testid="severity-list"');
    expect(html).toContain('data-testid="stage-list"');
    expect(html).toContain('data-testid="category-list"');
    expect(html.indexOf('severity-list')).toBeLessThan(html.indexOf('stage-list'));
    expect(html.indexOf('stage-list')).toBeLessThan(html.indexOf('category-list'));
  });

  it('shows no stage section on an ended room (and so no stage advance)', () => {
    const html = renderToStaticMarkup(
      <StatePill
        status="resolved"
        stage="triggered"
        defaultOpen
        stageSlot={<StageControl layout="list" stage="triggered" onAdvance={noop} />}
        categorySlot={<CategoryOverrideControl layout="list" category={null} onSetCategory={noop} />}
      />,
    );
    expect(html).not.toContain('Stage');
    expect(html).not.toContain('Converging');
    expect(html).toContain('Classification');
  });

  it('an archived room offers no controls at all', () => {
    const html = renderToStaticMarkup(
      <StatePill
        status="archived"
        archived
        defaultOpen
        severitySlot={<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />}
        categorySlot={<CategoryOverrideControl layout="list" category="app" onSetCategory={noop} />}
      />,
    );
    expect(html).not.toContain('Severity');
    expect(html).not.toContain('Classification');
  });

  it('says the alert recovered, and that the room is still open, while the room is open', () => {
    const recovered = { at: '2026-10-18T10:01:00Z', by: 'Datadog' };
    const open = renderToStaticMarkup(<StatePill status="open" recovered={recovered} defaultOpen />);
    expect(open).toContain('data-testid="state-recovered-line"');
    expect(open).toContain('Datadog reports the alert recovered');
    expect(open).toContain('The room is still open.');
    const ended = renderToStaticMarkup(<StatePill status="resolved" recovered={recovered} defaultOpen />);
    expect(ended).not.toContain('state-recovered-line');
  });

  it('compact: a severity dot and the short severity, the whole state in its name and the popover (phone)', () => {
    const html = renderToStaticMarkup(<StatePill severity="sev1" status="open" stage="converging" live compact />);
    expect(html).toContain('wr-state-pill--compact');
    expect(html).toContain('ds-dot--danger');
    expect(html).toContain('ds-dot--pulse');
    expect(html).toContain('>SEV1<');
    expect(html).not.toContain('class="wr-state-word"'); // the stage is not in the face, only in the name
    expect(html).toContain('<span class="wr-state-sr">Live, SEV1 · Converging</span>');
    expect(html).toContain('aria-haspopup="dialog"');
    const open = renderToStaticMarkup(<StatePill severity="sev1" status="open" stage="converging" compact defaultOpen />);
    expect(open).toContain('data-testid="state-full"');
    expect(open).toContain('SEV1 · Converging</p>');
    // Not live and not set: a plain dot and "No sev".
    const unset = renderToStaticMarkup(<StatePill status="open" compact />);
    expect(unset).not.toContain('ds-dot--pulse');
    expect(unset).toContain('>No sev<');
    expect(unset).toContain('No severity · Triggered');
  });

  it('compact on an ended room says the status in the face and never pulses', () => {
    const html = renderToStaticMarkup(<StatePill severity="sev2" status="resolved" live compact />);
    expect(html).toContain('>Resolved</span>');
    expect(html).not.toContain('ds-dot--pulse');
    expect(html).toContain('SEV2 · Resolved');
  });

  it('is a plain label, not a popover trigger, when nothing would be inside (an archived room)', () => {
    const html = renderToStaticMarkup(
      <StatePill
        status="archived"
        archived
        stage="triggered"
        severitySlot={<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />}
        stageSlot={<StageControl layout="list" stage="triggered" onAdvance={noop} />}
        categorySlot={<CategoryOverrideControl layout="list" category="app" onSetCategory={noop} />}
      />,
    );
    expect(html).toContain('data-testid="state-pill"');
    expect(html).toContain('Archived');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('aria-haspopup');
    expect(html).not.toContain('wr-state-caret');
    expect(html).toContain('wr-state-pill--static');
    // Open by default changes nothing: there is no panel to open.
    expect(renderToStaticMarkup(<StatePill status="archived" archived defaultOpen />)).not.toContain('role="dialog"');
  });

  it('stays a popover trigger whenever something applies: a resolved room, a timer line, a recovery', () => {
    const resolved = renderToStaticMarkup(
      <StatePill status="resolved" categorySlot={<CategoryOverrideControl layout="list" category="app" onSetCategory={noop} />} />,
    );
    expect(resolved).toContain('aria-haspopup="dialog"');
    expect(resolved).toContain('wr-state-caret');
    expect(renderToStaticMarkup(<StatePill status="archived" archived before={<i>TIMER</i>} />)).toContain('aria-haspopup="dialog"');
    expect(renderToStaticMarkup(<StatePill status="open" recovered={{ at: '2026-10-18T10:01:00Z', by: 'Datadog' }} />)).toContain('aria-haspopup="dialog"');
  });

  it('statePillHasBody follows the same rules as the sections', () => {
    const none = { ended: false, archived: false, hasBefore: false, hasSeverity: false, hasStage: false, hasCategory: false, showRecovered: false };
    expect(statePillHasBody(none)).toBe(false);
    expect(statePillHasBody({ ...none, hasStage: true })).toBe(true);
    // Ended: the stage is gone, severity and classification stay; archived: they are gone as well.
    expect(statePillHasBody({ ...none, ended: true, hasStage: true })).toBe(false);
    expect(statePillHasBody({ ...none, ended: true, hasSeverity: true })).toBe(true);
    expect(statePillHasBody({ ...none, ended: true, archived: true, hasSeverity: true, hasCategory: true, hasStage: true })).toBe(false);
    expect(statePillHasBody({ ...none, ended: true, archived: true, hasBefore: true })).toBe(true);
  });

  it('renders what the header puts before the sections', () => {
    const html = renderToStaticMarkup(
      <StatePill status="open" defaultOpen before={<i>BEFORE</i>} severitySlot={<SeverityControl layout="list" severity="sev2" onSetSeverity={noop} />} />,
    );
    expect(html.indexOf('BEFORE')).toBeLessThan(html.indexOf('severity-list'));
  });
});
