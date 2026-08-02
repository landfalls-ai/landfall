// Converts the marketing brand sprites (apps/marketing/src/assets/sprites/*.svg)
// into the compact pixel grids `@landfall/email-templates` renders as HTML
// tables.
//
// Why not just <img src="…"> the SVG? Two reasons, both fatal in email:
// Gmail and Outlook strip SVG entirely, and every major client blocks remote
// images by default — so the brand mark would be missing on first open, which
// is exactly the moment it has to be there. A table of coloured <td>s is not
// an image, so nothing blocks it, and it stays crisp at any zoom (which is
// what a pixel sprite wants anyway).
//
// Run: pnpm exec ts-node --compiler-options '{"module":"commonjs"}' tools/sprites-to-email-pixels.ts
// Writes: libs/email-templates/src/sprites.ts (checked in — the emails must
// not depend on this script at build time).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(__dirname, '..');
const SPRITE_DIR = join(REPO_ROOT, 'apps/marketing/src/assets/sprites');
const OUT_FILE = join(REPO_ROOT, 'libs/email-templates/src/sprites.ts');

/** Sprites the email templates use, in the order they appear in the output. */
const SPRITES: Array<{ export: string; file: string; alt: string }> = [
  { export: 'MARK_ON_LIGHT', file: 'mark-onlight.svg', alt: 'Landfall' },
  { export: 'MARK_ON_DEEP_SEA', file: 'mark-ondeepsea.svg', alt: 'Landfall' },
  { export: 'BEACON', file: 'beacon-mascot.svg', alt: "Beacon, Landfall's lighthouse" },
  { export: 'ICON_STORM', file: 'icon-storm.svg', alt: 'Storm' },
  { export: 'ICON_SUN', file: 'icon-sun.svg', alt: 'Clear skies' },
];

const RECT_RE = /<rect\s+x="([\d.]+)"\s+y="([\d.]+)"[^>]*fill="([^"]+)"/g;
const VIEWBOX_RE = /viewBox="0 0 (\d+) (\d+)"/;

/** A sprite as a row-major grid of hex colours; `null` is transparent. */
interface Grid {
  width: number;
  height: number;
  rows: Array<Array<string | null>>;
}

function parseSprite(svg: string): Grid {
  const viewBox = VIEWBOX_RE.exec(svg);
  if (!viewBox) throw new Error('sprite has no integer-unit viewBox');
  const width = Number(viewBox[1]);
  const height = Number(viewBox[2]);

  const rows: Array<Array<string | null>> = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => null),
  );

  RECT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = RECT_RE.exec(svg)) !== null) {
    const x = Math.round(Number(match[1]));
    const y = Math.round(Number(match[2]));
    if (x < 0 || x >= width || y < 0 || y >= height) continue;
    rows[y][x] = match[3].toLowerCase();
  }

  return { width, height, rows };
}

/**
 * Encodes each row as run-length pairs `[colour, length]` — a 14x18 sprite is
 * 252 cells but only ~70 runs, and every run becomes one `<td colspan>` rather
 * than one `<td>` per pixel. That difference is the difference between a 15KB
 * mascot and a 4KB one, and Gmail clips a message at 102KB.
 */
function encodeRows(grid: Grid): string {
  return grid.rows
    .map((row) => {
      const runs: Array<[string | null, number]> = [];
      for (const cell of row) {
        const last = runs[runs.length - 1];
        if (last && last[0] === cell) last[1] += 1;
        else runs.push([cell, 1]);
      }
      const encoded = runs
        .map(([colour, length]) => `[${colour === null ? 'null' : `'${colour}'`}, ${length}]`)
        .join(', ');
      return `    [${encoded}],`;
    })
    .join('\n');
}

const banner = `// GENERATED FILE — do not edit by hand.
//
// Source: apps/marketing/src/assets/sprites/*.svg (the landing page's own
// sprites, so an email and the website can never drift apart).
// Regenerate: pnpm exec ts-node --compiler-options '{"module":"commonjs"}' tools/sprites-to-email-pixels.ts
//
// Each sprite is row-major run-length encoded: every row is a list of
// [colour, runLength] pairs, and \`null\` means transparent. See
// ./pixel-art.ts for how a grid becomes an email-safe HTML table.

import type { Sprite } from './pixel-art';
`;

const body = SPRITES.map(({ export: name, file, alt }) => {
  const grid = parseSprite(readFileSync(join(SPRITE_DIR, file), 'utf8'));
  return `/** \`${file}\` — ${grid.width}x${grid.height}. */
export const ${name}: Sprite = {
  width: ${grid.width},
  height: ${grid.height},
  alt: ${JSON.stringify(alt)},
  rows: [
${encodeRows(grid)}
  ],
};`;
}).join('\n\n');

writeFileSync(OUT_FILE, `${banner}\n${body}\n`, 'utf8');
// eslint-disable-next-line no-console
console.log(`wrote ${OUT_FILE}`);
