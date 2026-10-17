// catch-up-text.spec.ts — contracts/catch-up-view.md rule 7: fixed English
// headings, deterministic, no raw ids, honest empty and cut sections.
import type { CatchUpItem, CatchUpView } from '@landfall/context-frame';
import { renderCatchUpText } from '../src';

const LINK = 'https://app.example/o/acme/incidents/7c9e6679-7425-40de-944b-e07fc1f90ae7';
const item = (seq: number | null, text: string, kind: CatchUpItem['kind'] = 'established', by?: string): CatchUpItem => ({ seq, text, kind, ...(by ? { by } : {}) });

function view(over: Partial<CatchUpView> = {}): CatchUpView {
  return {
    incidentLabel: 'Acme 42',
    title: 'Checkout errors',
    asOf: '2026-10-17T10:00:00.000Z',
    asOfSeq: 40,
    audience: 'external',
    known: { items: [item(5, 'The origin returned 502s', 'established', 'Dana Ops')], more: 0 },
    tried: { items: [item(7, 'Not the database', 'ruled-out', 'Ravi IC')], more: 0 },
    pending: { items: [item(11, 'Roll back the deploy', 'suggested', 'Beacon')], more: 0 },
    pagesIncluded: false,
    empty: false,
    ...over,
  };
}

describe('renderCatchUpText', () => {
  it('renders the fixed headings, the items and the room link', () => {
    const t = renderCatchUpText(view(), LINK);
    expect(t.split('\n')).toEqual([
      'Handoff brief: Acme 42, Checkout errors',
      'As of 2026-10-17T10:00:00.000Z.',
      '',
      'Known',
      '- The origin returned 502s (Dana Ops)',
      '',
      'Tried',
      '- Not the database (Ravi IC)',
      '',
      'Pending',
      '- Roll back the deploy (Beacon)',
      '',
      `Open the room: ${LINK}`,
    ]);
  });

  it('is identical for the same view', () => {
    expect(renderCatchUpText(view(), LINK)).toBe(renderCatchUpText(view(), LINK));
  });

  it('contains no UUID outside the caller-supplied room link', () => {
    const t = renderCatchUpText(view(), 'https://app.example/o/acme/incidents/42');
    expect(t).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('uses "Still open at resolution" and a resolved heading for the resolve summary', () => {
    const t = renderCatchUpText(view(), LINK, { heading: 'resolve', resolution: { by: 'Dana Ops', note: 'Rolled back build 4471' } });
    expect(t.startsWith('Resolved: Acme 42, Checkout errors\nResolved by Dana Ops. Rolled back build 4471\n')).toBe(true);
    expect(t).toContain('\nStill open at resolution\n');
    expect(t).not.toContain('\nPending\n');
  });

  it('says "Nothing recorded yet." for an empty section', () => {
    const t = renderCatchUpText(view({ tried: { items: [], more: 0 }, pending: { items: [], more: 0 } }), LINK);
    expect(t).toContain('Tried\nNothing recorded yet.');
    expect(t).toContain('Pending\nNothing recorded yet.');
  });

  it('adds "and N more in the room" to a cut section', () => {
    const t = renderCatchUpText(view({ known: { items: [item(5, 'one')], more: 3 } }), LINK);
    expect(t).toContain('- one\nand 3 more in the room');
  });

  it('marks an unconfirmed item and keeps a page line readable', () => {
    const t = renderCatchUpText(
      view({
        audience: 'room',
        pending: { items: [item(9, 'Maybe the cache', 'unconfirmed'), item(null, 'Sam was paged and has not joined yet', 'unacked-page')], more: 0 },
      }),
      LINK,
    );
    expect(t).toContain('- Maybe the cache (unconfirmed)');
    expect(t).toContain('- Sam was paged and has not joined yet');
  });

  it('escapes untrusted text: no markup, no control characters, no raw angle brackets', () => {
    const t = renderCatchUpText(view({ title: '<b>x</b>\n@everyone', known: { items: [item(1, 'a <script>\nb & c')], more: 0 } }), LINK);
    expect(t).not.toContain('<');
    expect(t).not.toContain('>');
    expect(t).toContain('&lt;script&gt; b &amp; c');
  });

  it('omits the subject cleanly when there is no label and no title', () => {
    expect(renderCatchUpText(view({ incidentLabel: undefined, title: null }), LINK).split('\n')[0]).toBe('Handoff brief');
  });
});
