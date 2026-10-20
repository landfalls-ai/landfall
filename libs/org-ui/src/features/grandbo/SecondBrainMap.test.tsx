// SecondBrainMap.test.tsx: the map's frame (specs/20261018-ui-overhaul, T073). The
// layout itself (what is drawn where) is pinned in mindmap.test.ts; this is what the
// SVG and its bar say: a Legend popover instead of an instruction column, no hint
// line, and labels that keep 28 characters before they are cut.
import { renderToStaticMarkup } from 'react-dom/server';
import type { GrandboEntry } from '../../api';
import { MAP_KEY_LINE, MapLegend, SecondBrainMap } from './SecondBrainMap';
import { ROOT_ID, buildMindMap } from './mindmap';
import { ENTRIES } from './learning.fixtures';

const live = ENTRIES.filter((e) => e.maturity !== 'retired');

describe('<MapLegend>', () => {
  it('is a Legend button, and what it says waits in the popover', () => {
    const html = renderToStaticMarkup(<MapLegend entries={live} retired={0} />);
    expect(html).toMatch(/>Legend<\/button>/);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('Dotted');
  });

  it('opened: says what an outline means in one line, then what each colour groups', () => {
    const html = renderToStaticMarkup(<MapLegend entries={live} retired={0} defaultOpen />);
    expect(MAP_KEY_LINE).toBe('Dotted: one incident. Heavy: established. Red: contradicted.');
    expect(html).toContain(MAP_KEY_LINE);
    expect(html).toContain('aria-label="Map legend"');
    expect(html).toContain('Services');
    expect(html).toContain('Click a branch to go deeper. Click the centre to go back up.');
    expect(html).not.toContain('How to read this');
  });

  it('opened: says how many retired thoughts are left off the map, in the singular and the plural', () => {
    expect(renderToStaticMarkup(<MapLegend entries={live} retired={1} defaultOpen />)).toContain('1 retired thought is left off the map; the list can show it.');
    expect(renderToStaticMarkup(<MapLegend entries={live} retired={3} defaultOpen />)).toContain('3 retired thoughts are left off the map; the list can show them.');
    expect(renderToStaticMarkup(<MapLegend entries={live} retired={0} defaultOpen />)).not.toContain('retired');
  });
});

describe('<SecondBrainMap>', () => {
  const root = buildMindMap(live, 'Incident memory');
  const map = (props: Partial<Parameters<typeof SecondBrainMap>[0]> = {}): string =>
    renderToStaticMarkup(<SecondBrainMap slug="acme" root={root} focusId={ROOT_ID} onFocus={() => undefined} selectedEntryId={null} onSelect={() => undefined} {...props} />);

  it('puts what it is given as its legend at the end of its bar, and has no hint line', () => {
    const html = map({ legend: <button type="button">The legend</button> });
    expect(html).toMatch(/<span class="sb-trail-end"><button type="button">The legend<\/button><\/span>/);
    expect(html).not.toContain('sb-map-hint');
    expect(html).not.toContain('Click a branch to go deeper');
    // Drilled in, the hint is still gone.
    expect(map({ focusId: root.children[0].id })).not.toContain('Click a branch');
  });

  it('draws no bar end when there is nothing for it', () => {
    expect(map()).not.toContain('sb-trail-end');
  });

  it('keeps 28 characters of a label and the whole text in the node\'s title', () => {
    const long = 'A rather long thought title that runs on';
    const thought: GrandboEntry = { ...live[0], id: 'long', title: long, subjectKey: 'solo', subjectType: 'service' };
    const solo = buildMindMap([thought], 'Incident memory');
    const subject = solo.children[0].children[0];
    const html = renderToStaticMarkup(<SecondBrainMap slug="acme" root={solo} focusId={subject.id} onFocus={() => undefined} selectedEntryId={null} onSelect={() => undefined} />);
    // 27 characters and an ellipsis; the title element carries the whole of it.
    expect(html).toContain(`>${long.slice(0, 27).trimEnd()}…</text>`);
    expect(html).toContain(`<title>${long}.`);
    const exact = 'a'.repeat(28);
    const e2 = buildMindMap([{ ...thought, title: exact }], 'Incident memory');
    expect(renderToStaticMarkup(<SecondBrainMap slug="acme" root={e2} focusId={e2.children[0].children[0].id} onFocus={() => undefined} selectedEntryId={null} onSelect={() => undefined} />)).toContain(`>${exact}</text>`);
  });
});
