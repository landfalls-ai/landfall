import { renderToStaticMarkup } from 'react-dom/server';
import { ExactTimeSr } from './ExactTimeSr';
import { exactTime } from './relativeTime';

describe('<ExactTimeSr>', () => {
  it('prints the exact time as visually hidden text, after a comma so it reads on from the relative one', () => {
    const iso = '2026-10-15T09:30:00.000Z';
    expect(renderToStaticMarkup(<ExactTimeSr iso={iso} />)).toBe(`<span class="ds-table-sr">, ${exactTime(iso)}</span>`);
  });

  it('prints nothing for a missing or unparseable time', () => {
    expect(renderToStaticMarkup(<ExactTimeSr iso={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<ExactTimeSr iso={null} />)).toBe('');
    expect(renderToStaticMarkup(<ExactTimeSr iso="not a date" />)).toBe('');
  });
});
