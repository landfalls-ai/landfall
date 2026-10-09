import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VIZ_PALETTE, seriesColorVar, vizTokens } from '../src';
import { contrast, validateCategorical, validateSequential } from './palette-validator';

describe('visualization palette', () => {
  it.each(['light', 'dark'] as const)('%s series palette passes the six checks on its surface', (mode) => {
    const p = VIZ_PALETTE[mode];
    const r = validateCategorical(p.series, mode, p.surface);
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it.each(['light', 'dark'] as const)('%s sequential ramp is monotonic', (mode) => {
    expect(validateSequential(VIZ_PALETTE[mode].sequential).failures).toEqual([]);
  });

  it('status colors are legible on the dark surface and never reuse a series hex', () => {
    const p = VIZ_PALETTE.dark;
    for (const hex of Object.values(p.status)) expect(contrast(hex, p.surface)).toBeGreaterThanOrEqual(3);
    for (const hex of Object.values(VIZ_PALETTE.light.status)) expect(VIZ_PALETTE.light.series).not.toContain(hex);
  });

  it('assigns series colors in fixed order and folds beyond the slots', () => {
    expect(seriesColorVar(0)).toBe('var(--viz-1)');
    expect(seriesColorVar(7)).toBe('var(--viz-8)');
    expect(seriesColorVar(8)).toBe('var(--viz-other)');
  });

  it('the map marker tokens are declared once per theme block (light, dark media, dark toggle)', () => {
    const css = readFileSync(join(__dirname, '../../warroom-ui/src/ds/tokens.css'), 'utf8');
    for (const name of ['--viz-map-dot', '--viz-map-quiet']) {
      expect((css.match(new RegExp(`${name}:`, 'g')) ?? []).length).toBe(3);
    }
    const toggleBlock = css.slice(css.indexOf(":root[data-theme='dark']"));
    expect(toggleBlock).toContain('--viz-map-quiet: rgba(255, 255, 255, 0.45)');
  });

  it('warroom-ui tokens.css carries exactly these values in both modes', () => {
    const css = readFileSync(join(__dirname, '../../warroom-ui/src/ds/tokens.css'), 'utf8');
    for (const mode of ['light', 'dark'] as const) {
      for (const [name, hex] of Object.entries(vizTokens(mode))) {
        expect(css).toContain(`${name}: ${hex}`);
      }
    }
  });
});
