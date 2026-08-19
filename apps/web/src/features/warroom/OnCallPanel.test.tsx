import { renderToStaticMarkup } from 'react-dom/server';
import { OnCallPanelBody } from './OnCallPanelBody';
import type { OnCallScheduleView } from '../../api/oncall';

const NOW_MS = Date.parse('2026-08-19T15:45:00.000Z');

describe('<OnCallPanelBody> (story #212/#213, epic #193 P0-3)', () => {
  it('renders nothing when there is no view yet (loading)', () => {
    expect(renderToStaticMarkup(<OnCallPanelBody view={undefined} nowMs={NOW_MS} />)).toBe('');
  });

  it('renders nothing when the org has no PagerDuty schedule data (US1 AC3)', () => {
    const view: OnCallScheduleView = { resolution: { outcome: 'no-coverage', current: null, next: null }, handoffWarning: null };
    expect(renderToStaticMarkup(<OnCallPanelBody view={view} nowMs={NOW_MS} />)).toBe('');
  });

  it('renders current + next with real display names, never a raw id', () => {
    const view: OnCallScheduleView = {
      resolution: {
        outcome: 'resolved',
        current: { responders: [{ responderId: 'PD7HQ2X', displayName: 'Dana Ops', role: 'primary' }], startsAt: 't0', endsAt: 't1' },
        next: { responders: [{ responderId: 'PD8XY99', displayName: 'Ravi On', role: 'primary' }], startsAt: 't1', endsAt: 't2' },
      },
      handoffWarning: null,
    };
    const html = renderToStaticMarkup(<OnCallPanelBody view={view} nowMs={NOW_MS} />);
    expect(html).toContain('Dana Ops');
    expect(html).toContain('Ravi On');
    expect(html).not.toContain('PD7HQ2X');
    expect(html).not.toContain('PD8XY99');
  });

  it('renders the handoff-warning countdown when present', () => {
    const view: OnCallScheduleView = {
      resolution: {
        outcome: 'resolved',
        current: { responders: [{ responderId: 'PD7HQ2X', displayName: 'Dana Ops', role: 'primary' }], startsAt: 't0', endsAt: '2026-08-19T16:00:00.000Z' },
        next: { responders: [{ responderId: 'PD8XY99', displayName: 'Ravi On', role: 'primary' }], startsAt: '2026-08-19T16:00:00.000Z', endsAt: 't2' },
      },
      handoffWarning: {
        outgoing: { responderId: 'PD7HQ2X', displayName: 'Dana Ops', role: 'primary' },
        incoming: { responderId: 'PD8XY99', displayName: 'Ravi On', role: 'primary' },
        handoffAt: '2026-08-19T16:00:00.000Z',
        minutesUntil: 15,
      },
    };
    const html = renderToStaticMarkup(<OnCallPanelBody view={view} nowMs={NOW_MS} />);
    expect(html).toContain('hands off to');
    expect(html).toContain('15 min');
  });

  it('renders current alone (no upcoming shift known yet)', () => {
    const view: OnCallScheduleView = {
      resolution: {
        outcome: 'resolved',
        current: { responders: [{ responderId: 'PD7HQ2X', displayName: 'Dana Ops', role: 'primary' }], startsAt: 't0', endsAt: 't1' },
        next: null,
      },
      handoffWarning: null,
    };
    const html = renderToStaticMarkup(<OnCallPanelBody view={view} nowMs={NOW_MS} />);
    expect(html).toContain('Dana Ops');
    expect(html).not.toContain('hands off to');
  });
});
