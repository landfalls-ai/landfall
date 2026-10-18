// UseInInvestigations.test.tsx: specs/20261018-ui-overhaul (T057, FR-023).
// Replaces MarketplacePanelView.test.tsx: the Marketplace tab and its Install and
// Uninstall buttons are gone; the same facts (who may change it, the question
// before turning off, a refused turn-off shown inline, the kinds and the
// transport) are checked on the switch inside a provider's detail.
import { renderToStaticMarkup } from 'react-dom/server';
import type { MarketplaceListing } from '@landfall/contracts';
import {
  ADMINS_ONLY_NOTE,
  DISABLE_CONSEQUENCE,
  SWITCH_LABEL,
  UseInInvestigationsView,
  changedLine,
  refusalText,
  sourceSummary,
  type UseInInvestigationsViewProps,
} from './UseInInvestigations';

const noop = (): void => undefined;

const datadog: MarketplaceListing = {
  id: 'datadog',
  name: 'Datadog',
  kinds: ['metrics', 'logs'],
  transport: 'bundled',
  installed: true,
  connectionCount: 2,
};
const remote: MarketplaceListing = {
  id: 'remote-source',
  name: 'Your own source',
  kinds: ['changes'],
  transport: 'hosted',
  installed: false,
  connectionCount: 0,
};

const base: UseInInvestigationsViewProps = {
  listing: datadog,
  isAdmin: true,
  busy: false,
  confirming: false,
  refusal: null,
  error: null,
  onToggle: noop,
  onConfirmOff: noop,
  onCancelOff: noop,
};
const render = (props: Partial<UseInInvestigationsViewProps>) =>
  renderToStaticMarkup(<UseInInvestigationsView {...base} {...props} />);

describe('sourceSummary and refusalText', () => {
  it('lists each kind once, and says "Hosted by you" for a hosted source and nothing for bundled', () => {
    expect(sourceSummary(datadog)).toBe('Metrics · Logs');
    expect(sourceSummary(remote)).toBe('Changes · Hosted by you');
    expect(sourceSummary({ kinds: ['metrics', 'metrics'], transport: 'bundled' })).toBe('Metrics');
    expect(sourceSummary({ kinds: [], transport: 'bundled' })).toBe('');
    expect(sourceSummary(datadog)).not.toContain('Bundled');
  });

  it('words the refusal around the connection count', () => {
    expect(refusalText(1)).toBe('Remove its connection first.');
    expect(refusalText(0)).toBe('Remove its connection first.');
    expect(refusalText(3)).toBe('Remove its 3 connections first.');
  });
});

describe('UseInInvestigationsView', () => {
  it('is one labelled switch, on for an installed source, with the kinds as small text', () => {
    const html = render({});
    expect(html).toContain(SWITCH_LABEL);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-label="Use in investigations"');
    expect(html).toContain('Metrics · Logs');
    expect(html).not.toContain('disabled=""');
    // No Install, Uninstall or Bundled button words survive.
    for (const gone of ['>Install<', '>Uninstall<', 'Bundled', 'Installed ']) expect(html).not.toContain(gone);
  });

  it('is off for an uninstalled source and says who runs a hosted one', () => {
    const html = render({ listing: remote });
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Hosted by you');
  });

  it('is disabled for a member, with the reason on a focusable wrapper and said in words beside the switch', () => {
    const html = render({ isAdmin: false });
    expect(html).toContain('disabled=""');
    expect(html).toContain('integ-use-locked');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain(ADMINS_ONLY_NOTE);
    expect(render({})).not.toContain(ADMINS_ONLY_NOTE);
  });

  it('says when the switch last changed, without naming an id, and says nothing when it never has', () => {
    const on = changedLine({ installed: true, changedAt: '2026-10-17T10:30:00.000Z' });
    expect(on.startsWith('Turned on ')).toBe(true);
    expect(changedLine({ installed: false, changedAt: '2026-10-17T10:30:00.000Z' }).startsWith('Turned off ')).toBe(true);
    expect(changedLine({ installed: true })).toBe('');
    expect(changedLine({ installed: true, changedAt: 'nonsense' })).toBe('');
    const html = render({ listing: { ...datadog, changedAt: '2026-10-17T10:30:00.000Z', changedBy: 'a1b2c3d4-0000-4000-8000-000000000000' } });
    expect(html).toContain('Turned on ');
    expect(html).not.toContain('a1b2c3d4');
    expect(render({})).not.toContain('Turned on ');
  });

  it('is disabled while a write is in flight', () => {
    expect(render({ busy: true })).toContain('disabled=""');
  });

  it('asks before turning off and carries the consequence', () => {
    const html = render({ confirming: true });
    expect(html).toContain('Turn off Datadog?');
    expect(html).toContain(DISABLE_CONSEQUENCE);
    expect(DISABLE_CONSEQUENCE).toBe('Hides it from every investigation in this organization.');
    expect(html).toContain('>Cancel<');
    expect(html).toContain('>Turn off<');
    expect(render({})).not.toContain('Turn off Datadog?');
  });

  it('shows a refused turn-off inline as a warning notice', () => {
    const html = render({ refusal: 'Remove its connection first.' });
    expect(html).toContain('ds-notice--warning');
    expect(html).toContain('Remove its connection first.');
    expect(html).toContain('role="status"');
  });

  it('shows any other failure as a danger notice', () => {
    const html = render({ error: 'Could not turn this source off.' });
    expect(html).toContain('ds-notice--danger');
    expect(html).toContain('role="alert"');
  });
});
