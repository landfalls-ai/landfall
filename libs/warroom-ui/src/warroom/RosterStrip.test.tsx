// RosterStrip.test.tsx — the roster row (feature 20260921-101054, FR-001..
// FR-003, FR-034). Rendered to a static string under the node environment;
// the Sources query is SEEDED into the cache because a static render never
// subscribes a query (nothing fetches, nothing resolves).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { IncidentEvent } from '../api/incidents';
import type { Presence, RoomSources } from '../api/warroom';
import { configureWarRoomUi, warRoomHost } from '../host';
import { roomSourcesKey } from './hooks/useRoomSources';
import { RosterStrip, foldAgents, foldPeople } from './RosterStrip';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

const presence: Presence[] = [
  // Maya has the room open in a browser tab AND runs an edge agent: one person.
  { humanActorId: 'u-maya', agentInstanceId: 'web:u-maya:tab-1', displayName: 'Maya K', kind: 'member', status: 'present' },
  { humanActorId: 'u-maya', agentInstanceId: 'ai-1', displayName: 'Maya K', edgeAgentLabel: 'Claude Code', kind: 'member', status: 'present' },
  // Ria is a web viewer only, gone quiet.
  { humanActorId: 'u-ria', agentInstanceId: 'web:u-ria:tab-9', displayName: 'Ria', kind: 'member', status: 'away' },
  // A session that left is not on the roster at all.
  { humanActorId: 'u-old', agentInstanceId: 'ai-old', displayName: 'Old Timer', edgeAgentLabel: 'Cursor', status: 'left' },
];

const events: IncidentEvent[] = [
  { seq: 0, type: 'incident.opened', payload: {} },
  { seq: 1, type: 'agent.run.started', payload: { model: 'qwen3-coder:30b' } },
  { seq: 2, type: 'agent.step', payload: { text: 'Querying CloudFront 5xx by edge' } },
  { seq: 3, type: 'agent.step', payload: { text: 'Comparing origin latency before the deploy' } },
];

const sources: RoomSources = {
  attachments: [],
  memoryInPlay: 3,
  integrations: [{ source: 'datadog', connection: 'c-1', label: 'Datadog (prod)' }],
  repos: [{ owner: 'landfalls-ai', repo: 'landfall', service: 'core-api', status: 'mapped' }],
  listening: true,
};

/** `seeded: null` renders before the Sources read has answered. */
function render(props: Partial<Parameters<typeof RosterStrip>[0]> = {}, seeded: RoomSources | null = sources): string {
  const client = new QueryClient();
  if (seeded) client.setQueryData(roomSourcesKey(SLUG, INCIDENT), seeded);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <RosterStrip presence={presence} events={events} slug={SLUG} incident={INCIDENT} {...props} />
    </QueryClientProvider>,
  );
}

describe('foldPeople / foldAgents', () => {
  it('folds a web tab and an edge agent of one human into one person, present if either is', () => {
    const people = foldPeople(presence);
    expect(people.map((p) => p.name)).toEqual(['Maya K', 'Ria']);
    expect(people[0].status).toBe('present');
    expect(people[1].status).toBe('away');
  });

  it('names an agent after its owner and the host it runs in, and drops sessions that left', () => {
    expect(foldAgents(presence).map((a) => a.label)).toEqual(["Maya K's Claude Code"]);
  });
});

describe('RosterStrip', () => {
  it('lists every present human once with a presence dot, and counts web viewers', () => {
    const html = render();
    expect(html).toContain('Maya K');
    expect(html).toContain('Ria');
    expect(html).not.toContain('Old Timer');
    expect(html).toContain('wr-roster-dot--present');
    expect(html).toContain('wr-roster-dot--away');
    expect(html).toMatch(/data-testid="roster-people" data-count="2"/);
    expect(html).toContain('2 people');
    // One initials avatar per person, in a participant hue token, round.
    expect((html.match(/class="wr-roster-avatar"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/color:var\(--hue-\d\)/);
    expect(html).not.toMatch(/var\(--hue-\d\)[0-9a-f]{2}/);
  });

  it('shows Beacon investigating with its last step', () => {
    const html = render();
    expect(html).toMatch(/data-testid="roster-beacon"/);
    expect(html).toContain('investigating');
    expect(html).toContain('Comparing origin latency before the deploy');
    expect(html).not.toContain('Querying CloudFront 5xx by edge');
  });

  it('shows Beacon idle with no step once the run has concluded', () => {
    const html = render({ events: [...events, { seq: 4, type: 'agent.run.concluded', payload: {} }] });
    expect(html).toContain('>idle<');
    expect(html).not.toContain('Comparing origin latency');
  });

  it('shows Beacon replying between a reaction and its reply', () => {
    const html = render({
      events: [
        { seq: 0, type: 'chat.message', payload: { text: 'hi' } },
        { seq: 1, type: 'agent.reaction', payload: {} },
      ],
    });
    expect(html).toContain('>replying<');
  });

  it("lists every external agent as <owner>'s <host> with a square mark in the owner's hue", () => {
    const html = render();
    expect(html).toContain("Maya K&#x27;s Claude Code");
    expect(html).toContain('wr-roster-agent-mark');
    expect(html).toMatch(/data-testid="roster-agents" data-count="1"/);
  });

  it('lists the sources: memory in play, each integration, each repo', () => {
    const html = render();
    expect(html).toContain('Org Memory · 3 memories in play');
    expect(html).toContain('Datadog (prod)');
    expect(html).toContain('landfalls-ai/landfall');
    expect(html).toMatch(/data-testid="roster-sources" data-count="3"/);
  });

  it('renders no Sources group before the read has answered', () => {
    const html = render({}, null);
    expect(html).not.toContain('roster-sources');
    expect(html).toContain('roster-people');
  });

  it('offers the "Beacon is listening" toggle, on by default, reflecting the folded state', () => {
    const on = render();
    expect(on).toContain('data-testid="roster-listening"');
    expect(on).toContain('wr-roster-listen--on');
    expect(on).toMatch(/type="checkbox" checked/);
    const off = render({ events: [...events, { seq: 9, type: 'beacon.listening.changed', payload: { listening: false } }] });
    expect(off).not.toContain('wr-roster-listen--on');
    expect(off).not.toMatch(/type="checkbox" checked/);
  });

  it('hides the toggle for a read-only viewer while every row still renders (FR-034)', () => {
    const html = render({ readOnly: true });
    expect(html).not.toContain('roster-listening');
    expect(html).toContain('Maya K');
    expect(html).toContain("Maya K&#x27;s Claude Code");
    expect(html).toContain('Org Memory · 3 memories in play');
  });

  it("derives read-only from the host's canWrite when the prop is absent", () => {
    const prior = warRoomHost();
    try {
      configureWarRoomUi({ ...prior, canWrite: false });
      expect(render()).not.toContain('roster-listening');
      configureWarRoomUi({ ...prior, canWrite: undefined });
      expect(render()).toContain('roster-listening');
    } finally {
      configureWarRoomUi(prior);
    }
  });

  it('keeps the collapse control the presence strip used to carry', () => {
    expect(render()).toContain('Collapse the war-room panel');
  });
});
