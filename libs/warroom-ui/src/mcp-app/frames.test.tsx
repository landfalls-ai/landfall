// frames.test.tsx — the switchboard and room card render what they are given, as text
// (specs/20261008-150000-edge-components FR-10). String-rendered, like every other
// component test in this package (no jsdom in this repo).
import { renderToStaticMarkup } from 'react-dom/server';
import { IncidentsView, RoomView, peopleLine, standingOf, clock } from './frames';
import type { IncidentsPayload, RoomPayload } from './bridge';

const list: IncidentsPayload = {
  org: 'Acme',
  incidents: [
    { incident: 'Acme 172', title: 'orders-db-replica-lag', severity: 'SEV1', status: 'open', elapsed: '3m', people: 0 },
    { incident: 'Acme 168', title: 'cloudfront-5xx-high', severity: 'SEV2', status: 'investigating', elapsed: '42m', people: 4 },
  ],
  openUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=incidents',
};

const room: RoomPayload = {
  incident: 'Acme 168',
  title: 'cloudfront-5xx-high',
  status: 'investigating',
  phase: 'hypothesis formed',
  severity: 'SEV2',
  elapsed: '42m',
  focus: { text: 'web-edge', by: 'Carol' },
  established: [{ statement: 'The deploy correlates with the rise.', basis: 'admitted-claim' }],
  open: [{ statement: 'eu-west-1 peaks at 6%.', basis: 'staged-claim' }],
  people: [{ name: 'Bob Stone', via: 'Claude Code', presence: 'here', latest: { text: 'The 5xx rise starts at 15:45Z.', basis: 'staged-claim' } }],
  timeline: [{ who: 'Bob Stone', text: 'The 5xx rise starts at 15:45Z.', at: '2026-10-08T15:45:00.000Z' }],
  openUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=incidents',
};

describe('IncidentsView', () => {
  const html = renderToStaticMarkup(<IncidentsView payload={list} onShowRoom={() => undefined} onOpen={() => undefined} />);

  it('draws one card per incident with its severity stripe, status, age and people', () => {
    expect(html).toContain('Open incidents');
    expect(html).toContain('Acme · 2');
    expect(html).toContain('lf-sev--danger');
    expect(html).toContain('lf-sev--warning');
    expect(html).toContain('investigating');
    expect(html).toContain('open 42m');
    expect(html).toContain('4 people in the room');
    expect(html).toContain('Nobody in the room yet');
    expect(html.match(/Show the room/g)).toHaveLength(2);
  });

  it('links out only through the URL the frame built', () => {
    expect(html).toContain('href="https://app.landfalls.ai/?org=1&amp;slug=acme&amp;tab=incidents"');
    expect(html).toContain('Open in Landfall');
  });

  it('says so when nothing is open, and waits before the first result', () => {
    expect(renderToStaticMarkup(<IncidentsView payload={{ org: 'Acme', incidents: [] }} />)).toContain('No incident is open right now.');
    expect(renderToStaticMarkup(<IncidentsView payload={null} />)).toContain('Waiting for the incident list.');
  });
});

describe('RoomView', () => {
  const html = renderToStaticMarkup(<RoomView room={room} onRefresh={() => undefined} onOpen={() => undefined} onBack={() => undefined} />);

  it('draws the header, established and open, people with their latest words, and the timeline', () => {
    expect(html).toContain('Acme 168');
    expect(html).toContain('Focus: web-edge, set by Carol');
    expect(html).toContain('The deploy correlates with the rise.');
    expect(html).toContain('eu-west-1 peaks at 6%.');
    expect(html).toContain('Open items are not established.');
    expect(html).toContain('Bob Stone');
    expect(html).toContain('>BS<');
    expect(html).toContain('Claude Code');
    expect(html).toContain('15:45Z');
    expect(html).toContain('Refresh');
    expect(html).toContain('Back to incidents');
    expect(html).toContain('Open in Landfall');
  });

  it('renders free text as text, never as markup', () => {
    const hostile = renderToStaticMarkup(<RoomView room={{ ...room, title: '<img src=x onerror=alert(1)>' }} />);
    expect(hostile).not.toContain('<img');
  });

  it('uses plain words with no em dash', () => {
    expect(html).not.toContain('—');
  });
});

describe('helpers', () => {
  it('words a standing from the basis', () => {
    expect(standingOf('admitted-claim')).toBe('admitted');
    expect(standingOf('staged-claim')).toBe('staged');
    expect(standingOf(undefined, 'working-theory')).toBe('not established');
    expect(standingOf(undefined)).toBeUndefined();
  });

  it('counts people in plain words', () => {
    expect(peopleLine(undefined)).toBeUndefined();
    expect(peopleLine(1)).toBe('1 person in the room');
  });

  it('shows a time as HH:MMZ, or nothing', () => {
    expect(clock('2026-10-08T15:45:00.000Z')).toBe('15:45Z');
    expect(clock('soon')).toBe('');
  });
});
