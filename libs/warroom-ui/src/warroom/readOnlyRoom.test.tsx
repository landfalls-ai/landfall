// readOnlyRoom.test.tsx — feature 20260921-101054 (T062, FR-034).
//
// Each component already tests its own read-only branch. This suite asserts
// the property ACROSS them, because that is the one a reviewer actually cares
// about and the one a new card can silently break: a viewer who cannot write
// to the room sees every row, chip and card, and not one control that would
// change the room's state.
//
// Navigation is deliberately NOT a control here. The staged-claim placeholder's
// "review" link and a search hit only move the viewer (to the Context tab, to a
// message they can already see) and append nothing, so they stay available.
// FR-034 withholds the affordances that write, not the ability to look around.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatStream } from './ChatStream';
import { BeaconPopover, RoomBar, ScopePopover } from './RoomBar';
import { ContextStrip } from './ContextStrip';
import { Composer } from './Composer';
import { MemoryProposalCard } from './cards/MemoryProposalCard';
import { RelatedIncidentsCard } from './cards/RelatedIncidentsCard';
import { ChangeCard } from './cards/ChangeCard';
import type { IncidentEvent } from '../api/incidents';
import type { RoomSources } from '../api/warroom';
import { roomSourcesKey } from './hooks/useRoomSources';
import { pathsKey, vettingKey } from './hooks/useVetting';
import { VettingPanel } from './VettingPanel';
import { PagingActionsPanel } from './PagingActionsPanel';
import { BusinessImpactPanelBody } from './BusinessImpactPanelBody';
import type { ContextItemVetting, PathConfidence } from '../api/vetting';
import type { IncidentBusinessImpact } from '../api/businessImpact';

const SLUG = 'o';
const INCIDENT = 'i';
const sources: RoomSources = {
  attachments: [],
  memoryInPlay: 2,
  integrations: [],
  repos: [],
  listening: true,
};

/** A static render never subscribes a query, so the Sources read is seeded. */
function withClient(node: React.ReactElement): string {
  const client = new QueryClient();
  client.setQueryData(roomSourcesKey(SLUG, INCIDENT), sources);
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

/** Every affordance that appends an event or mutates room state. */
const STATE_CHANGING = [
  'wr-react-btn', // the four reactions
  'wr-reply-btn',
  'wr-flag-btn',
  'wr-retry-btn',
  'roster-listening', // the "Beacon is listening" toggle
  'wr-ctxstrip-remove', // detach an attachment
  'wr-composer', // the whole composer: send, + attach, @ mentions
  'wr-card-btn', // accept / reject / edit / judge / confirm mapping
  'wr-card-fact-actions',
  'wr-card-expiry',
];

const events: IncidentEvent[] = [
  {
    seq: 1,
    type: 'chat.message',
    actorType: 'human',
    actorId: 'u1',
    payload: { text: 'checkout is 5xx', displayName: 'Dana' },
  },
  {
    seq: 2,
    type: 'agent.finding',
    actorType: 'agent',
    actorId: 'diagnosis-agent',
    payload: { text: 'Error rate rose after the deploy.', resource: 'cloudwatch/query' },
  },
];

const attachments = [
  {
    seq: 9,
    kind: 'window' as const,
    ref: { since: '2026-09-19T17:00:00Z', until: '2026-09-19T19:00:00Z' },
    label: 'the deploy window',
    by: { humanActorId: 'u1', displayName: 'Dana' },
  },
];

function readOnlyRoom(): string {
  return [
    // 2026-09-21: the room bar, and the two popovers that hold its write
    // controls — a static render cannot click one open, so they are rendered
    // directly, which is also the only way this suite can see them at all.
    withClient(<RoomBar presence={[]} events={events} slug={SLUG} incident={INCIDENT} attachments={attachments} readOnly />),
    renderToStaticMarkup(<BeaconPopover state="investigating" step="Querying 5xx" listening />),
    renderToStaticMarkup(<ScopePopover attachments={attachments} sources={[]} readOnly onDetach={() => undefined} />),
    renderToStaticMarkup(<ContextStrip attachments={attachments} readOnly />),
    renderToStaticMarkup(<ChatStream events={events} investigation="idle" readOnly />),
    renderToStaticMarkup(<Composer onSend={() => undefined} sending={false} readOnly />),
    renderToStaticMarkup(
      <MemoryProposalCard
        facts={[
          {
            key: 'f1',
            title: 'checkout-api pool limit',
            summary: 'The connection pool caps at 20.',
            subjectType: 'service',
            subjectKey: 'checkout-api',
          },
        ]}
      />,
    ),
    renderToStaticMarkup(
      <RelatedIncidentsCard
        candidates={[
          { incidentId: 'i-9', displayId: 'LH-9', title: 'Pool exhausted', score: 0.7, entryIds: [] },
        ]}
        orgSlug="o"
        readOnly
      />,
    ),
    renderToStaticMarkup(
      <ChangeCard
        owner="landfall"
        repo="core-api"
        commits={[
          {
            sha: 'abc1234',
            message: 'lower the cart timeout',
            author: 'Dana',
            url: 'https://example.invalid/c',
            at: '2026-09-19T18:00:00Z',
          },
        ]}
        pulls={[]}
        mappingStatus="pending-confirmation"
        readOnly
      />,
    ),
  ].join('\n');
}

describe('a read-only viewer sees the room but cannot change it (FR-034)', () => {
  it('renders no state-changing control anywhere in the room', () => {
    const html = readOnlyRoom();
    for (const control of STATE_CHANGING) {
      expect(html).not.toContain(control);
    }
  });

  it('still renders the content: rows, chips, cards and attachments', () => {
    const html = readOnlyRoom();
    expect(html).toContain('checkout is 5xx');
    expect(html).toContain('Error rate rose after the deploy.');
    expect(html).toContain('checkout-api pool limit'); // the memory proposal's fact
    expect(html).toContain('Pool exhausted'); // the related incident
    expect(html).toContain('core-api'); // the change card's repo
    expect(html).toContain('lower the cart timeout'); // its commit
    expect(html).toContain('the deploy window'); // the attachment chip
  });

  it('a writable viewer does get the controls, so the assertion above means something', () => {
    // Without this, a component that rendered nothing at all would pass the
    // first test for the wrong reason.
    const writable = [
      renderToStaticMarkup(<BeaconPopover state="idle" listening onListening={() => undefined} />),
      renderToStaticMarkup(<ScopePopover attachments={attachments} sources={[]} onDetach={() => undefined} />),
      renderToStaticMarkup(<Composer onSend={() => undefined} sending={false} />),
      // The memory proposal card left this list on 2026-10-02: it is read-only
      // for everyone now. A related-incident judgment is still a card control.
      renderToStaticMarkup(
        <RelatedIncidentsCard
          candidates={[{ incidentId: 'i-9', displayId: 'LH-9', title: 'Pool exhausted', score: 0.7, entryIds: [] }]}
          orgSlug="o"
          onJudge={() => undefined}
        />,
      ),
    ].join('\n');
    expect(writable).toContain('roster-listening');
    expect(writable).toContain('wr-ctxstrip-remove');
    expect(writable).toContain('wr-composer');
    expect(writable).toContain('wr-card-btn');
  });
});

// landfalls-ai/landfall#2408: the panels the room page mounts on the canvas. Each one reads for a
// viewer and offers nothing that writes: no vote, no override, no report, no paging draft.
describe('a read-only viewer sees the canvas panels but cannot act in them (landfalls-ai/landfall#2408)', () => {
  const actor: ContextItemVetting['poster'] = { humanActorId: 'h-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' };
  const flagged: ContextItemVetting = {
    targetSeq: 7,
    targetKind: 'finding',
    poster: actor,
    state: 'flagged',
    tally: { targetSeq: 7, concur: 1, dissent: 0, net: 1, distinctVoters: 1, concurByKind: { human: 1, agent: 0 } },
    flags: [],
    rejectionReason: 'wrong region',
  };
  const quarantined: ContextItemVetting = { ...flagged, targetSeq: 8, state: 'quarantined' };
  const restored: ContextItemVetting = { ...flagged, targetSeq: 9, state: 'restored' };
  const path: PathConfidence = { pathId: 'p1', label: 'The pool is exhausted', score: 0.6, voters: [], favored: true };

  const vettingPanel = (readOnly: boolean): string => {
    const client = new QueryClient();
    client.setQueryData(vettingKey(SLUG, INCIDENT), { items: [flagged, quarantined, restored], quarantinedSeqs: [8], incidentOpen: true });
    client.setQueryData(pathsKey(SLUG, INCIDENT), [path]);
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <VettingPanel slug={SLUG} incident={INCIDENT} readOnly={readOnly} />
      </QueryClientProvider>,
    );
  };

  const pagingPanel = (readOnly: boolean): string => {
    const client = new QueryClient();
    client.setQueryData(['paging-links', SLUG, INCIDENT], { pagerDutyIncidentId: 'PD1', opsgenieAlertId: null });
    client.setQueryData(['paging-write-status', SLUG], { pagerDuty: { configured: true, writeEnabled: true }, opsgenie: { configured: false, writeEnabled: false } });
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <PagingActionsPanel slug={SLUG} incident={INCIDENT} readOnly={readOnly} />
      </QueryClientProvider>,
    );
  };

  const impact: IncidentBusinessImpact = {
    impact: {
      state: 'impacted',
      entries: [{ processId: 'p1', title: 'Checkout', tier: null, rtoMinutes: null, owner: null, label: 'at-risk', established: false, path: ['Checkout', 'orders-db'], evidence: [] }],
      truncated: false,
      omittedCount: 0,
      affectedResourceCount: 1,
    },
    myReports: ['p1'],
    otherProcesses: [{ id: 'p2', title: 'Refunds' }],
  } as IncidentBusinessImpact;
  const impactPanel = (readOnly: boolean): string =>
    renderToStaticMarkup(<BusinessImpactPanelBody data={impact} busy={false} onReport={() => undefined} readOnly={readOnly} />);

  it('context vetting: every item, tally and path still shows, with no vote, override, restore or confidence button', () => {
    const html = vettingPanel(true);
    expect(html).toContain('Context vetting');
    expect(html).toContain('#7');
    expect(html).toContain('wrong region');
    expect(html).toContain('quarantined');
    expect(html).toContain('restored (contested)');
    expect(html).toContain('The pool is exhausted');
    for (const control of ['✕ wrong', '✓ valid', 'override-hide', '↺ restore', 'hide again', 'Set my confidence']) {
      expect(html).not.toContain(control);
    }
  });

  it('context vetting: a member who may write gets all of those controls', () => {
    const html = vettingPanel(false);
    for (const control of ['✕ wrong', '✓ valid', 'override-hide', '↺ restore', 'hide again', 'Set my confidence']) {
      expect(html).toContain(control);
    }
  });

  it('paging actions: not drawn at all for a viewer, drawn for a member who may write', () => {
    expect(pagingPanel(true)).toBe('');
    expect(pagingPanel(false)).toContain('Acknowledge in PagerDuty');
  });

  it('business impact: the process and why it is listed stay, the report controls go', () => {
    const html = impactPanel(true);
    expect(html).toContain('Checkout');
    expect(html).toContain('Checkout &gt; orders-db');
    for (const control of ['Report:', 'Your report:', 'Withdraw my report', 'Report as affected', 'Something else affected?', 'Started earlier']) {
      expect(html).not.toContain(control);
    }
    const writer = impactPanel(false);
    expect(writer).toContain('Your report:');
    expect(writer).toContain('Withdraw my report');
    expect(writer).toContain('Report as affected');
  });
});
