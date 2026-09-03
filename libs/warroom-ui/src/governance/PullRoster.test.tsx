// PullRoster.test.tsx — Main-Context Governance T041 (US3, FR-016).
import { renderToStaticMarkup } from 'react-dom/server';

import { PullRoster, latestPullAt, rosterStateText } from './PullRoster';
import { NOW, roster } from './fixtures';

describe('rosterStateText — the three states FR-016 names', () => {
  it('current', () => {
    expect(rosterStateText(roster[0], NOW)).toBe('current');
  });
  it('behind, with how long ago the last pull was', () => {
    expect(rosterStateText(roster[1], NOW)).toBe('behind · last pull 28m ago');
  });
  it('no agent or companion bound', () => {
    expect(rosterStateText(roster[2], NOW)).toBe('no agent or companion bound');
  });
  it('behind and never pulled, when an agent is bound but has not fetched', () => {
    expect(rosterStateText({ ...roster[1], agents: [{ agentInstanceId: 'x' }] }, NOW)).toBe('behind · never pulled');
  });
  it('picks the latest pull across a member’s agents', () => {
    expect(latestPullAt(roster[0])).toBe('2026-09-03T10:51:00.000Z');
  });
});

describe('<PullRoster>', () => {
  it('renders one entry per member, not per agent (US3 scenario 3)', () => {
    const html = renderToStaticMarkup(<PullRoster roster={roster} now={NOW} />);
    expect((html.match(/class="gov-roster-row"/g) ?? []).length).toBe(3);
    expect((html.match(/Dana Ops/g) ?? []).length).toBe(1);
    // ...but both of Dana's agents are listed under her.
    expect(html).toContain('Claude Code · agent session · last pull 10:31Z');
    expect(html).toContain('Companion · edge companion · last pull 10:51Z');
  });

  it('labels guests as guests and shows each state', () => {
    const html = renderToStaticMarkup(<PullRoster roster={roster} now={NOW} />);
    expect(html).toContain('Vic Guest (guest)');
    expect(html).toContain('>current<');
    expect(html).toContain('behind · last pull 28m ago');
    expect(html).toContain('no agent or companion bound');
    expect(html).not.toContain('h-dana');
  });

  it('says a web-app read is not a pull (US3 scenario 5)', () => {
    const html = renderToStaticMarkup(<PullRoster roster={[]} now={NOW} />);
    expect(html).toContain('No joined members yet.');
    expect(html).toContain('reading the room in the web app does not count');
  });
});
