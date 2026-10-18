// SuggestionsCard.test.tsx — suggest-only remediation, 2026-09-28. The canvas
// Suggestions section: every suggestion (Beacon's and any agent's), present
// whether or not Beacon ever ran, with the one "Record as applied" control.
// String-render (this repo installs no jsdom).
import { renderToStaticMarkup } from 'react-dom/server';
import { SuggestionsCard, SuggestionRows, isPlaceholderValue, suggestionMeta } from './SuggestionsCard';
import { SUGGESTIONS_SECTION_ID, type Suggestion } from './suggestions';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown>): IncidentEvent => ({
  seq,
  type,
  payload,
  occurredAt: '2026-09-03T12:00:00Z',
});
const fast = ev(1, 'remediation.proposed', {
  remediationId: 'rem-fast',
  version: 'v1',
  track: 'fast-stabilization',
  kind: 'action',
  description: 'Roll the origin back',
  dryRunPreview: 'origin',
  blastRadius: 'all origin traffic',
  undo: 'redeploy',
  agentInstanceId: 'diagnosis-agent',
});
const mit = ev(2, 'remediation.proposed', {
  remediationId: 'rem-mit',
  version: 'v2',
  track: 'production-mitigation',
  kind: 'action',
  description: 'Add the missing index',
  dryRunPreview: 'db',
  agentInstanceId: 'diagnosis-agent',
});
const agent = ev(4, 'edge.action.proposed', {
  description: 'Drain the connection pool',
  humanActorId: 'u-2',
  displayName: 'Ravi IC',
  edgeAgentLabel: 'Claude Code',
});

const render = (events: IncidentEvent[], props: Partial<Parameters<typeof SuggestionsCard>[0]> = {}) =>
  renderToStaticMarkup(<SuggestionsCard events={events} onMarkApplied={() => true} {...props} />);
const controls = (html: string) => (html.match(/Record as applied/g) ?? []).length;

describe('SuggestionsCard', () => {
  it('renders nothing when the room holds no suggestion', () => {
    expect(render([ev(0, 'chat.message', { text: 'hi' })])).toBe('');
  });

  it("exists with only an agent's suggestion, no Beacon run at all", () => {
    const html = render([agent]);
    expect(html).toContain(`data-widget-id="${SUGGESTIONS_SECTION_ID}"`);
    expect(html).toContain('Suggestions · 1 not applied yet');
    expect(html).toContain('Drain the connection pool');
    // Named as the post-incident record names the same suggestion (2026-09-28 merge review).
    expect(html).toContain('Ravi IC (Claude Code)');
    expect(html).not.toContain('&#x27;s agent');
    expect(controls(html)).toBe(1);
  });

  it("lists Beacon's lanes with blast radius and undo, and an agent's suggestion, each recordable", () => {
    const html = render([fast, mit, agent]);
    expect(html).toContain('fast fix');
    expect(html).toContain('durable fix');
    expect(html).toContain('agent suggestion');
    expect(html).toContain('Blast radius: all origin traffic');
    expect(html).toContain('Undo: redeploy');
    expect(controls(html)).toBe(3);
    expect(html).toContain('Landfall never applies fixes. Apply it yourself, then record it here.');
    expect(html).not.toMatch(/Approve|Run now|Execute|dry-run|Mark applied externally/);
    expect(html).not.toContain('—');
  });

  it('shows who recorded a suggestion as applied and what was done, and drops its control', () => {
    const html = render([
      fast,
      agent,
      ev(5, 'remediation.applied-externally', { sourceSeq: 4, displayName: 'Dana Ops', action: 'drained it with kubectl', note: 'recovered in a minute' }),
    ]);
    expect(html).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: drained it with kubectl (recovered in a minute)');
    expect(html).not.toContain('Applied outside Landfall by');
    expect(html).toContain('data-suggestion-state="applied-externally"');
    expect(controls(html)).toBe(1);
  });

  it('an older record that carried only a note still reads plainly', () => {
    const html = render([fast, ev(3, 'remediation.applied-externally', { sourceSeq: 1, remediationId: 'rem-fast', displayName: 'Dana Ops', note: 'via the deploy CLI' })]);
    expect(html).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: via the deploy CLI');
  });

  // 2026-09-28: one remediationId per Beacon lane; a re-proposal bumps the version.
  it('offers the control on the current version of a lane only, and keeps an applied older one as applied', () => {
    const v2 = ev(6, 'remediation.proposed', {
      remediationId: 'rem-fast',
      version: 'v2',
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Scale the affected service out',
      dryRunPreview: 'service',
      agentInstanceId: 'diagnosis-agent',
    });
    const replacedOnly = render([fast, v2]);
    expect(replacedOnly).not.toContain('Roll the origin back');
    expect(controls(replacedOnly)).toBe(1);
    expect(replacedOnly).toContain('data-suggestion-seq="6"');

    const appliedThenReplaced = render([
      fast,
      ev(3, 'remediation.applied-externally', { sourceSeq: 1, remediationId: 'rem-fast', displayName: 'Dana Ops', action: 'rolled back' }),
      v2,
    ]);
    expect(appliedThenReplaced).toContain('Roll the origin back');
    expect(appliedThenReplaced).toContain('Applied outside Landfall, recorded by <b>Dana Ops</b>: rolled back');
    expect(controls(appliedThenReplaced)).toBe(1);
    expect(appliedThenReplaced).toContain('Suggestions · 1 not applied yet');
  });

  it('offers no control on a closed incident or without a handler (a read-only viewer)', () => {
    expect(controls(render([fast, agent], { incidentOpen: false }))).toBe(0);
    expect(controls(renderToStaticMarkup(<SuggestionsCard events={[fast, agent]} />))).toBe(0);
  });

  it('a no-action lane is informational', () => {
    const html = render([
      ev(1, 'remediation.proposed', {
        remediationId: 'rem-mit',
        version: 'v1',
        track: 'production-mitigation',
        kind: 'none',
        insufficientEvidence: true,
        description: 'Root cause undetermined',
        dryRunPreview: '(no action)',
      }),
    ]);
    // T041: the description says it; the card no longer adds a state label, a blast radius or an undo.
    expect(html).toContain('Root cause undetermined');
    expect(html).not.toContain('nothing evidence-backed');
    expect(html).not.toContain('Blast radius');
    expect(html).not.toContain('Undo');
    expect(controls(html)).toBe(0);
    expect(html).not.toContain('not applied yet');
    // ...but the suggest-only line stays whenever the card shows (FR-011).
    expect(html).toContain('Landfall never applies fixes.');
  });

  it('hides "n/a" blast radius and undo on a no-action suggestion and on a placeholder value (T041)', () => {
    const noAction = ev(1, 'remediation.proposed', {
      remediationId: 'rem-mit',
      version: 'v1',
      track: 'production-mitigation',
      kind: 'none',
      insufficientEvidence: true,
      description: 'Root cause undetermined',
      dryRunPreview: '(no action)',
      blastRadius: 'n/a (no action proposed)',
      undo: 'n/a (nothing was changed)',
    });
    const html = render([noAction]);
    expect(html).not.toContain('n/a');
    expect(html).not.toContain('wg-suggestion-meta');
    // A real action with a placeholder blast radius shows only the part that says something.
    const partly = ev(2, 'remediation.proposed', {
      remediationId: 'rem-fast',
      version: 'v1',
      track: 'fast-stabilization',
      kind: 'action',
      description: 'Roll the origin back',
      dryRunPreview: 'origin',
      blastRadius: 'n/a',
      undo: 'redeploy the previous version',
    });
    const partlyHtml = render([partly]);
    expect(partlyHtml).not.toContain('Blast radius');
    expect(partlyHtml).toContain('Undo: redeploy the previous version');
  });

  it('glows when a chat row points at it', () => {
    expect(render([agent], { flash: true })).toContain('wr-suggestions--flash');
    expect(render([agent])).not.toContain('wr-suggestions--flash');
  });
});

describe('suggestionMeta / isPlaceholderValue', () => {
  it('reads a placeholder as no statement', () => {
    for (const v of ['n/a', 'N/A (no action)', 'none', '-', '', undefined, '  ']) expect(isPlaceholderValue(v)).toBe(true);
    for (const v of ['all origin traffic', 'redeploy', 'none of the traffic, a restart is safe']) expect(isPlaceholderValue(v)).toBe(false);
  });

  it('a no-action suggestion states neither', () => {
    expect(suggestionMeta({ state: 'no-action', blastRadius: 'all traffic', undo: 'redeploy' })).toEqual([]);
    expect(suggestionMeta({ state: 'open', blastRadius: 'all traffic', undo: 'redeploy' })).toEqual([
      { label: 'Blast radius', value: 'all traffic' },
      { label: 'Undo', value: 'redeploy' },
    ]);
  });
});

describe('SuggestionRows', () => {
  it('names an older executed or failed lane as an older record', () => {
    const base: Omit<Suggestion, 'state' | 'seq'> = { track: 'fast-stabilization', description: 'x', by: 'Beacon' };
    const html = renderToStaticMarkup(
      <SuggestionRows
        suggestions={[
          { ...base, seq: 1, state: 'executed' },
          { ...base, seq: 2, state: 'failed', track: 'production-mitigation' },
        ]}
        onMarkApplied={() => true}
      />,
    );
    expect(html).toContain('executed (older record)');
    expect(html).toContain('failed (older record)');
    expect(controls(html)).toBe(0);
  });
});
