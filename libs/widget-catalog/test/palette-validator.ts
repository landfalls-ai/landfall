// A TypeScript port of the dataviz skill's scripts/validate_palette.js (the six
// checks: lightness band, chroma floor, CVD separation with Machado 2009 severity-1
// simulation, normal-vision floor, contrast). Kept in the test tree so CI fails when
// someone swaps a brand color that breaks the gates.
const BAND: Record<'light' | 'dark', [number, number]> = { light: [0.43, 0.77], dark: [0.48, 0.67] };
const CHROMA_FLOOR = 0.1;
const CVD_TARGET = 8.0;
const CVD_FLOOR = 6.0;
const NORMAL_FLOOR = 15.0;
const CONTRAST_MIN = 3.0;

const MACHADO: Record<string, number[][]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

const hex2srgb = (h: string): number[] => {
  const s = h.trim().replace(/^#/, '');
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
};
const s2lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lin = (h: string): number[] => hex2srgb(h).map(s2lin);
const relLum = (h: string): number => {
  const [r, g, b] = lin(h);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
function oklabFromLin([r, g, b]: number[]): number[] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const oklch = (h: string): [number, number] => {
  const [L, a, b] = oklabFromLin(lin(h));
  return [L, Math.hypot(a, b)];
};
function simulate(h: string, kind: string): number[] {
  const [r, g, b] = lin(h);
  const M = MACHADO[kind];
  const clamp = (c: number): number => Math.max(0, Math.min(1, c));
  return [clamp(M[0][0] * r + M[0][1] * g + M[0][2] * b), clamp(M[1][0] * r + M[1][1] * g + M[1][2] * b), clamp(M[2][0] * r + M[2][1] * g + M[2][2] * b)];
}
function deltaE(h1: string, h2: string, kind?: string): number {
  const a = oklabFromLin(kind ? simulate(h1, kind) : lin(h1));
  const b = oklabFromLin(kind ? simulate(h2, kind) : lin(h2));
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export interface PaletteReport {
  ok: boolean;
  failures: string[];
  relief: string[];
}

export function validateCategorical(palette: string[], mode: 'light' | 'dark', surface: string): PaletteReport {
  const [lo, hi] = BAND[mode];
  const failures: string[] = [];
  const relief: string[] = [];
  const offband = palette.filter((c) => {
    const L = oklch(c)[0];
    return L < lo || L > hi;
  });
  if (offband.length) failures.push(`lightness band: ${offband.join(',')}`);
  const lowc = palette.filter((c) => oklch(c)[1] < CHROMA_FLOOR);
  if (lowc.length) failures.push(`chroma floor: ${lowc.join(',')}`);
  const pairs = Array.from({ length: palette.length - 1 }, (_, i) => [i, i + 1] as const);
  let worst = Infinity;
  for (const kind of ['protan', 'deutan']) for (const [i, j] of pairs) worst = Math.min(worst, deltaE(palette[i], palette[j], kind));
  if (worst < CVD_FLOOR) failures.push(`CVD separation ${worst.toFixed(1)} < ${CVD_FLOOR}`);
  else if (worst < CVD_TARGET) relief.push(`CVD separation ${worst.toFixed(1)} in the 6–8 band: secondary encoding required`);
  let nworst = Infinity;
  for (const [i, j] of pairs) nworst = Math.min(nworst, deltaE(palette[i], palette[j]));
  if (nworst < NORMAL_FLOOR) failures.push(`normal-vision floor ${nworst.toFixed(1)} < ${NORMAL_FLOOR}`);
  const low = palette.filter((c) => contrast(c, surface) < CONTRAST_MIN);
  if (low.length) relief.push(`contrast below 3:1 on ${surface}: ${low.join(',')} (labels/legend required)`);
  return { ok: failures.length === 0, failures, relief };
}

/** Sequential ramp: lightness must be monotonic and steps distinguishable. */
export function validateSequential(ramp: string[]): PaletteReport {
  const failures: string[] = [];
  const Ls = ramp.map((c) => oklch(c)[0]);
  for (let i = 1; i < Ls.length; i++) {
    if (Ls[i] >= Ls[i - 1]) failures.push(`step ${i} is not darker than step ${i - 1}`);
    if (Ls[i - 1] - Ls[i] < 0.05) failures.push(`steps ${i - 1}/${i} too close (ΔL ${(Ls[i - 1] - Ls[i]).toFixed(3)})`);
  }
  return { ok: failures.length === 0, failures, relief: [] };
}
