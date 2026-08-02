// The sprite renderer is the one piece of this library that can look correct
// in a unit test and still shear in a mail client, so these specs assert the
// two structural properties a fixed-column table actually depends on.

import { renderSprite, type Sprite } from '../src';
import { BEACON, MARK_ON_LIGHT } from '../src/sprites';

const TINY: Sprite = {
  width: 4,
  height: 2,
  alt: 'tiny',
  rows: [
    [
      ['#ff0000', 2],
      [null, 2],
    ],
    [
      [null, 1],
      ['#00ff00', 3],
    ],
  ],
};

describe('renderSprite', () => {
  it('spans every row across the full sprite width', () => {
    // A run-length table whose rows do not each sum to `width` columns is a
    // sprite that will shear: the column grid stops lining up and every row
    // reflows on its own.
    for (const sprite of [TINY, BEACON, MARK_ON_LIGHT]) {
      for (const row of sprite.rows) {
        const spanned = row.reduce((sum, [, length]) => sum + length, 0);
        expect(spanned).toBe(sprite.width);
      }
    }
  });

  it('emits a ruler row that pins the column grid', () => {
    const html = renderSprite(TINY, { scale: 5 });
    // One single-column cell per sprite pixel, at zero height.
    expect((html.match(/height="0"/g) ?? []).length).toBe(TINY.width);
    expect(html).toContain('table-layout:fixed');
  });

  it('gives every run a colspan matching its run length', () => {
    const html = renderSprite(TINY, { scale: 5 });
    expect(html).toContain('colspan="2"');
    expect(html).toContain('colspan="3"');
    expect(html).toContain('bgcolor="#ff0000"');
    expect(html).toContain('bgcolor="#00ff00"');
  });

  it('leaves transparent runs unpainted, or fills them with the surface colour', () => {
    expect(renderSprite(TINY, { scale: 5 })).toContain(
      '<td colspan="2" width="10" height="5" style=',
    );
    expect(renderSprite(TINY, { scale: 5, background: '#001d6c' })).toContain('bgcolor="#001d6c"');
  });

  it('zeroes text metrics so empty cells cannot grow a line box', () => {
    const html = renderSprite(TINY, { scale: 5 });
    expect(html).toContain('font-size:0');
    expect(html).toContain('line-height:0');
  });

  it('scales to the requested pixel size', () => {
    const html = renderSprite(TINY, { scale: 5 });
    expect(html).toContain(`width="${TINY.width * 5}"`);
    expect(html).toContain(`height:${TINY.height * 5}px`);
  });

  it('labels itself for screen readers, which see a table and not a picture', () => {
    expect(renderSprite(BEACON, { scale: 2 })).toContain('role="img"');
    expect(renderSprite(BEACON, { scale: 2 })).toContain(`aria-label="${BEACON.alt}"`);
  });
});
