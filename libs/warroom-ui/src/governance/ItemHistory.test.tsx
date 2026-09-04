// ItemHistory.test.tsx — Main-Context Governance T032 (US2, FR-011/FR-012/FR-028).
import { renderToStaticMarkup } from 'react-dom/server';

import type { EntryTrail } from '../api/governance';
import { ItemHistory, barText, entryReasonText } from './ItemHistory';
import { finding, inContextFinding, inContextProposal, removedFinding, withdrawnFinding, dana } from './fixtures';

const bar: EntryTrail['requiredBar'] = { kind: 'corroboration', corroborators: 2, requireMember: true, requireHuman: false, contradictions: 0 };
const entry = (over: Partial<EntryTrail>): EntryTrail => ({ at: '2026-09-03T10:30:00.000Z', atSeq: 30, reason: 'bar-met', requiredBar: bar, contributions: [], verifiedBy: [], ...over });

describe('entryReasonText — every reason as a plain sentence', () => {
  it.each<[EntryTrail['reason'], string]>([
    ['bar-met', 'met the corroboration bar (needs 2 corroborations, one an org member)'],
    ['auto-verified', 'auto-verified by the platform'],
    ['grandfathered', 'entered before the gate was switched on'],
    ['gate-off', 'entered automatically; the gate was off'],
    ['gate-shadow', 'entered automatically; the gate was report-only'],
  ])('%s', (reason, text) => {
    expect(entryReasonText(entry({ reason }))).toBe(text);
  });

  it('names the human on a human override', () => {
    expect(entryReasonText(entry({ reason: 'human-override', overriddenBy: dana }))).toBe('admitted by Dana Ops');
  });

  it('prints "admitted by <name>: <reason>" on an admin admit with a reason (feature 20260904-095747 T027, FR-008)', () => {
    expect(entryReasonText(entry({ reason: 'human-override', overriddenBy: dana, overrideReason: 'confirmed on the LB health panel' }))).toBe(
      'admitted by Dana Ops: confirmed on the LB health panel',
    );
    // The reason is participant-authored DATA and is printed verbatim, never
    // interpreted; a nameless override still prints its reason.
    expect(entryReasonText(entry({ reason: 'human-override', overrideReason: 'seen live' }))).toBe('admitted by a human override: seen live');
  });

  it('renders the admin reason in the entry line of the history', () => {
    const html = renderToStaticMarkup(
      <ItemHistory item={{ ...inContextFinding, entry: entry({ reason: 'human-override', overriddenBy: dana, overrideReason: 'confirmed live' }) }} />,
    );
    expect(html).toContain('entered the main context at 10:30Z (#30): admitted by Dana Ops: confirmed live');
  });

  it('uses the denominator snapshot on a majority verdict', () => {
    expect(entryReasonText(entry({ reason: 'majority', snapshot: { joinedHumanCount: 3, required: 2, humanFor: 2, humanAgainst: 0 } }))).toBe(
      'accepted by a majority of 3 joined humans (2 for, 0 against, 2 required)',
    );
  });

  it('spells a bar in words for both kinds', () => {
    expect(barText({ kind: 'majority', joinedHumans: 3, required: 2 })).toBe('2 of 3 joined humans');
    expect(barText({ kind: 'corroboration', corroborators: 1, requireMember: false, requireHuman: true, contradictions: 0 })).toBe('needs 1 corroboration, a human in the chain');
  });
});

describe('<ItemHistory>', () => {
  it('lists proposer, positions, verification, entry and pulls in order for an admitted finding', () => {
    const html = renderToStaticMarkup(<ItemHistory item={inContextFinding} />);
    const idx = (s: string): number => html.indexOf(s);
    expect(idx('proposed by')).toBeGreaterThan(-1);
    expect(idx('Vic Guest (guest)')).toBeGreaterThan(idx('proposed by'));
    expect(html).toContain('reproduced with dig');
    expect(idx('verification succeeded by verification-service')).toBeGreaterThan(idx('Vic Guest (guest)'));
    expect(idx('entered the main context at 10:30Z')).toBeGreaterThan(idx('verification succeeded'));
    expect(html).toContain('met the corroboration bar');
    expect(idx('pulled by Dana Ops via agent session at 10:31Z')).toBeGreaterThan(idx('entered the main context'));
    expect(html).toContain('pulled by Vic Guest (guest) via edge companion at 10:32Z');
  });

  it('shows the agent signal as evidence with confidence, artifact count and "not counted"', () => {
    const html = renderToStaticMarkup(<ItemHistory item={inContextProposal} />);
    expect(html).toContain('evidence from Beacon (agent)');
    expect(html).toContain('confidence 0.85');
    expect(html).toContain('3 artifacts examined');
    expect(html).toContain('not counted');
    expect(html).toContain('accepted by a majority of 3 joined humans');
  });

  it('renders the entry trail, then the removal trail with each vote and reason, then the restoration (US4 scenarios 2/3)', () => {
    const html = renderToStaticMarkup(<ItemHistory item={removedFinding} />);
    const idx = (s: string): number => html.indexOf(s);
    expect(html).toContain('entered automatically; the gate was off');
    expect(idx('flagged by Vic Guest (guest)')).toBeGreaterThan(idx('entered automatically'));
    expect(html).toContain('the rollback finished before the spike');
    expect(html).toContain('Dana Ops voted out at 10:39Z');
    expect(html).toContain('timestamps disagree');
    expect(idx('removed from the main context at 10:40Z')).toBeGreaterThan(idx('Dana Ops voted out'));
    expect(idx('restored by Dana Ops at 10:50Z')).toBeGreaterThan(idx('removed from the main context'));
    // US3 scenario 4: the pull survives the removal.
    expect(idx('pulled by Dana Ops')).toBeGreaterThan(idx('restored by'));
  });

  it('shows a withdrawn item as one line with no content (FR-012)', () => {
    const html = renderToStaticMarkup(<ItemHistory item={withdrawnFinding} />);
    expect(html).toContain('withdrawn by Dana Ops at 10:45Z');
    expect(html).not.toContain('proposed by');
    expect((html.match(/<li/g) ?? []).length).toBe(1);
  });

  it('renders a waiting item with no entry and no removals without inventing either', () => {
    const html = renderToStaticMarkup(<ItemHistory item={finding(8)} />);
    expect(html).toContain('proposed by');
    expect(html).toContain('stated confidence 0.7');
    expect(html).not.toContain('entered the main context');
    expect(html).not.toContain('flagged by');
  });
});
