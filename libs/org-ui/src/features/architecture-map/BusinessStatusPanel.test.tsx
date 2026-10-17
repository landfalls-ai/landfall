import { renderToStaticMarkup } from 'react-dom/server';
import { BusinessStatusPanel, NOTHING_AFFECTED_TEXT } from './BusinessStatusPanel';
import type { BusinessStatusView } from '../../api';

const link = (id: string) => `/?warroom=1&incident=${id}`;

describe('<BusinessStatusPanel> (specs/20261017-business-impact-v2 slice 5)', () => {
  it('lists affected processes with their level and the rooms, then at-risk ones as working theories', () => {
    const status: BusinessStatusView = {
      openIncidents: 3,
      processes: [
        { processId: 'p1', title: 'Checkout', tier: 1, owner: 'Payments', state: 'affected', level: 'full', established: true, incidents: [{ incidentId: 'i1', displayId: 'Acme 4', title: 'Card payments failing', label: 'observed', level: 'full' }, { incidentId: 'i2', displayId: 'Acme 5', title: null, label: 'at-risk', level: null }] },
        { processId: 'p2', title: 'Order tracking', tier: 2, owner: null, state: 'at-risk', level: null, established: false, incidents: [{ incidentId: 'i1', displayId: 'Acme 4', title: null, label: 'at-risk', level: null }] },
      ],
    };
    const html = renderToStaticMarkup(<BusinessStatusPanel status={status} linkFor={link} />);
    expect(html).toContain('Right now');
    expect(html).toContain('Full outage');
    expect(html).toContain('href="/?warroom=1&amp;incident=i1"');
    expect(html).toContain('Acme 5');
    expect(html).toContain('At risk (working theory)');
    expect(html).toContain('Across the 3 newest open incidents');
    expect(html.indexOf('Checkout')).toBeLessThan(html.indexOf('Order tracking'));
  });

  it('says so when nothing is affected, and never prints a raw id', () => {
    const html = renderToStaticMarkup(<BusinessStatusPanel status={{ openIncidents: 1, processes: [] }} linkFor={link} />);
    expect(html).toContain(NOTHING_AFFECTED_TEXT);
    expect(html).toContain('Across the 1 newest open incident.');
  });

  it('an unestablished affected process is labelled a working theory', () => {
    const html = renderToStaticMarkup(
      <BusinessStatusPanel
        status={{ openIncidents: 1, processes: [{ processId: 'p', title: 'Checkout', tier: null, owner: null, state: 'affected', level: null, established: false, incidents: [{ incidentId: 'i', displayId: 'Acme 1', title: null, label: 'observed', level: null }] }] }}
        linkFor={link}
      />,
    );
    expect(html).toContain('Affected (working theory)');
  });
});
