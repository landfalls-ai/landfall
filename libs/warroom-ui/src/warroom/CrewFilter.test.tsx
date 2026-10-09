// CrewFilter.test.tsx — the investigator filter after feature 20260921-101054
// (R16/R17): the counts moved to RosterStrip, the hues are `var(--hue-N)`
// tokens and are tinted through `color-mix`, never a hex-alpha suffix.
import { renderToStaticMarkup } from 'react-dom/server';
import type { Presence } from '../api/warroom';
import { CrewFilter, hueTint, rosterCounts } from './CrewFilter';
import { projectInvestigators } from './investigators';

const presence: Presence[] = [
  { humanActorId: 'u-maya', agentInstanceId: 'ai-1', displayName: 'Maya K', edgeAgentLabel: 'Claude Code', status: 'present' },
  { humanActorId: 'u-ria', agentInstanceId: 'ai-2', displayName: 'Ria', status: 'away' },
];

describe('hueTint', () => {
  it('tints a var() colour through color-mix instead of a hex-alpha suffix', () => {
    expect(hueTint('var(--hue-2)')).toBe('color-mix(in srgb, var(--hue-2) 14%, transparent)');
    expect(hueTint('var(--hue-2)', 10)).toBe('color-mix(in srgb, var(--hue-2) 10%, transparent)');
  });
});

describe('CrewFilter', () => {
  it('no longer carries the people/agent counts (the roster owns them)', () => {
    const html = renderToStaticMarkup(<CrewFilter presence={presence} summary={[]} />);
    expect(html).not.toContain('2 people');
    expect(html).not.toContain('1 agent');
    expect(html).toContain('Filter');
    expect(html).toContain('investigator filter');
  });

  it('keeps the "N left" count, the one door to a departed session', () => {
    const left = [
      { type: 'edge.participant.joined', occurredAt: '2026-09-21T10:00:00Z', payload: { humanActorId: 'u-old', agentInstanceId: 'ai-old', displayName: 'Old Timer' } },
      { type: 'edge.participant.left', occurredAt: '2026-09-21T10:05:00Z', payload: { humanActorId: 'u-old', agentInstanceId: 'ai-old' } },
    ];
    expect(rosterCounts(projectInvestigators(left, presence, Date.now())).left).toBe(1);
    const html = renderToStaticMarkup(<CrewFilter presence={presence} summary={[]} events={left} />);
    expect(html).toContain('Filter · 1 left');
  });

  // The expanded chips read `crewExpanded` from the zustand store, and a
  // static render always sees the store's INITIAL state (zustand's server
  // snapshot), so the chips cannot be opened here; the voice-room avatars
  // use the same tint and render from props.
  it('tints the voice-room avatars through color-mix, with no hex-alpha on a token', () => {
    const html = renderToStaticMarkup(
      <CrewFilter presence={presence} summary={[]} voiceParticipants={['u-maya']} speakingIdentities={['u-maya']} />,
    );
    expect(html).toContain('crew-voice-people');
    expect(html).toContain('wr-crew-avatar--speaking');
    expect(html).toContain('color-mix(in srgb, var(--hue-');
    expect(html).not.toMatch(/var\(--hue-\d\)[0-9a-f]{2}/);
  });

  // 2026-09-21 (the room bar): the filter no longer owns a 43px row. Compact
  // renders the SAME control in the bar and moves its expanded content into a
  // popover, so the row stays one row.
  it('compact keeps the toggle and marks itself as a popover trigger', () => {
    const html = renderToStaticMarkup(<CrewFilter compact presence={presence} summary={[]} />);
    expect(html).toContain('wr-crew wr-crew--compact');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('Filter');
    // Closed at rest: a static render sees the store's initial state.
    expect(html).not.toContain('crew-filter-pop');
  });

  it('full-width is unchanged: no compact class, no popup role', () => {
    const html = renderToStaticMarkup(<CrewFilter presence={presence} summary={[]} />);
    expect(html).not.toContain('wr-crew--compact');
    expect(html).not.toContain('aria-haspopup');
  });
});
