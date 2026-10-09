// palette.ts — the visualization palette (the dataviz method's validated reference
// instance, validated again against Landfall's own surfaces #ffffff / #161616: all
// six checks pass in both modes; see specs/20260904-130050-canvas-widgets-v3/research.md R10).
// Series colors are assigned in FIXED ORDER by series index, never by rank, never
// cycled: a ninth series folds into "other". The CSS tokens in warroom-ui's
// tokens.css carry the same hex values (asserted by palette.spec.ts).

export interface Palette {
  surface: string;
  series: string[];
  status: { good: string; warning: string; serious: string; critical: string; neutral: string };
  sequential: string[];
  grid: string;
  axis: string;
  ink: string;
  inkMuted: string;
}

export const VIZ_PALETTE: { light: Palette; dark: Palette } = {
  light: {
    surface: '#ffffff',
    series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'],
    status: { good: '#0ca30c', warning: '#fab219', serious: '#ec835a', critical: '#d03b3b', neutral: '#898781' },
    sequential: ['#86b6ef', '#5598e7', '#2a78d6', '#1c5cab', '#104281'],
    grid: '#e1e0d9',
    axis: '#c3c2b7',
    ink: '#141414',
    inkMuted: '#898781',
  },
  dark: {
    surface: '#161616',
    series: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
    status: { good: '#0ca30c', warning: '#fab219', serious: '#ec835a', critical: '#d03b3b', neutral: '#898781' },
    sequential: ['#6da7ec', '#3987e5', '#256abf', '#184f95', '#0d366b'],
    grid: '#2c2c2a',
    axis: '#383835',
    ink: '#f2f2f2',
    inkMuted: '#898781',
  },
};

export const SERIES_SLOTS = VIZ_PALETTE.light.series.length;

/** The CSS variable for the n-th series (0-based). Beyond the slots: the "other" gray. */
export function seriesColorVar(index: number): string {
  return index < SERIES_SLOTS ? `var(--viz-${index + 1})` : 'var(--viz-other)';
}

export function toneColorVar(tone: string | undefined): string {
  switch (tone) {
    case 'good':
      return 'var(--viz-good)';
    case 'warning':
      return 'var(--viz-warning)';
    case 'serious':
      return 'var(--viz-serious)';
    case 'critical':
      return 'var(--viz-critical)';
    default:
      return 'var(--viz-neutral)';
  }
}

/** The `--viz-*` custom-property block for one mode (used to generate/assert tokens.css). */
export function vizTokens(mode: 'light' | 'dark'): Record<string, string> {
  const p = VIZ_PALETTE[mode];
  const out: Record<string, string> = {};
  p.series.forEach((hex, i) => (out[`--viz-${i + 1}`] = hex));
  out['--viz-other'] = p.inkMuted;
  out['--viz-good'] = p.status.good;
  out['--viz-warning'] = p.status.warning;
  out['--viz-serious'] = p.status.serious;
  out['--viz-critical'] = p.status.critical;
  out['--viz-neutral'] = p.status.neutral;
  p.sequential.forEach((hex, i) => (out[`--viz-seq-${i + 1}`] = hex));
  out['--viz-grid'] = p.grid;
  out['--viz-axis'] = p.axis;
  return out;
}
