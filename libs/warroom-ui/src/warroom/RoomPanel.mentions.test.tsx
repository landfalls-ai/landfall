// RoomPanel.mentions.test.tsx — `@` offers the people and agents in the room (FR-012).
//
// The composer always had a picker over people, agents and entities, but the
// room never passed it anyone, so "@pick" found nobody and a teammate could
// only be named by typing their name out. Found recording the demo on
// app.landfalls.ai, 2026-09-29.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Presence } from '../api/warroom';
import { mentionCandidates } from './MentionPicker';
import { mentionRoster } from './RoomBar';

const composerProps: Array<Record<string, unknown>> = [];
jest.mock('./Composer', () => ({
  ...jest.requireActual('./Composer'),
  Composer: (props: Record<string, unknown>) => {
    composerProps.push(props);
    return null;
  },
}));

// Imported after the mock so the panel renders the recording stub.
// eslint-disable-next-line import/first
import { RoomPanel } from './RoomPanel';

const JHONNY = 'u-jhonny';
const MAYA = 'u-maya';
const presence: Presence[] = [
  { humanActorId: JHONNY, agentInstanceId: 'web:1', displayName: 'jhonny', status: 'present' },
  { humanActorId: MAYA, agentInstanceId: 'web:2', displayName: 'maya', status: 'present' },
  { humanActorId: MAYA, agentInstanceId: 'edge:codex', displayName: 'maya', edgeAgentLabel: 'Codex', status: 'present' },
  { humanActorId: 'u-gone', agentInstanceId: 'web:3', displayName: 'gone', status: 'left' },
];

describe('mentionRoster', () => {
  it('names the people and agents in the room, without the viewer or anyone who left', () => {
    expect(mentionRoster(presence, JHONNY)).toEqual({
      people: [{ id: MAYA, name: 'maya' }],
      agents: [{ id: `${MAYA}::edge:codex`, name: "maya's Codex" }],
    });
  });

  it('with no viewer known, keeps everyone present', () => {
    expect(mentionRoster(presence).people.map((p) => p.name)).toEqual(['jhonny', 'maya']);
  });

  it('is what the picker finds for a partial name', () => {
    const found = mentionCandidates(mentionRoster(presence, JHONNY), 'ma');
    expect(found.map((m) => `${m.kind}:${m.name}`)).toEqual(['person:maya', "agent:maya's Codex"]);
  });
});

describe('RoomPanel gives the composer who is in the room', () => {
  it('passes people and agents, the viewer left out', () => {
    composerProps.length = 0;
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RoomPanel
          slug="acme"
          incident="inc-1"
          events={[{ seq: 0, type: 'incident.opened', payload: {} }]}
          presence={presence}
          summary={[]}
          investigation="idle"
          onSend={() => undefined}
          sending={false}
          viewerId={JHONNY}
        />
      </QueryClientProvider>,
    );
    const last = composerProps.at(-1);
    expect(last?.people).toEqual([{ id: MAYA, name: 'maya' }]);
    expect(last?.agents).toEqual([{ id: `${MAYA}::edge:codex`, name: "maya's Codex" }]);
  });
});
