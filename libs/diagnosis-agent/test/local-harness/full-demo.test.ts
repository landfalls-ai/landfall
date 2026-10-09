// full-demo.test.ts - the pure parts of the full-demo story: which element holds the mod pane's focus ring (read
// from a tmux capture with colors), and the films' arithmetic (the narration segments, which screen is in focus
// when, where the thumbnails sit, the overlay `enable` expressions, caption wrapping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusIsOn, invertedRuns } from '../../local-harness/terminal/focus';
import {
  enableExpr,
  focusIntervals,
  FOCUS,
  GRID,
  narrationSegments,
  panelLabel,
  SCREEN_ORDER,
  thumbIntervals,
  thumbOrder,
  thumbPosition,
  wrapText,
  type Narration,
} from '../../local-harness/terminal/fullfilm';

const E = '\x1b';

test('invertedRuns: only the reverse-video text of each line, colors dropped, a reset ends the run', () => {
  const ansi = [
    `${E}[38;5;246m Home │${E}[7m${E}[39m Vote ${E}[0m${E}[38;5;246m│ Wall │`,
    `${E}[1;7m ▸ web-edge-runbook.md   markdown · 4 KB ${E}[0m`,
    'plain line with no color',
    `${E}[7mclose (esc)${E}[27m and more`,
  ].join('\n');
  assert.deepEqual(invertedRuns(ansi), ['Vote', '▸ web-edge-runbook.md   markdown · 4 KB', 'close (esc)']);
});

test('invertedRuns: the numbers of a 256-colour or truecolor code are not attributes', () => {
  // 38;5;7 is "foreground colour 7", not reverse video; 48;2;7;7;7 likewise.
  assert.deepEqual(invertedRuns(`${E}[38;5;7mnot inverted${E}[0m ${E}[48;2;7;7;7mnor this${E}[0m`), []);
  assert.deepEqual(invertedRuns(`${E}[38;5;7;7mthis is${E}[0m`), ['this is']);
});

test('focusIsOn: the focused element is found by its words, whatever the case and the punctuation around them', () => {
  const ansi = `│ Home │ Vote │ Context │\n│${E}[7m ▸ Web-Edge-Runbook.md   markdown ${E}[0m│\n│ collab-bob (you) │`;
  assert.equal(focusIsOn(ansi, 'web-edge-runbook'), true);
  assert.equal(focusIsOn(ansi, 'collab-bob'), false, 'present on screen but not inverted');
  assert.equal(focusIsOn(ansi, ''), false);
});

const N: Narration[] = [
  { t: 10_000, screen: 'carol', text: 'The incident opens.' },
  { t: 40_000, screen: 'alice', text: 'Alice joins.' },
  { t: 70_000, screen: 'alice', text: 'Alice reads Home.' },
  { t: 100_000, screen: 'bob', text: 'Bob joins.' },
  { t: 130_000, screen: 'dave', text: 'Dave watches.' },
];

test('narrationSegments: each runs from its own start to the next, the first reaches back to the film start, the last to the end', () => {
  const segs = narrationSegments([N[2], N[0], N[1], N[3], N[4]], 5_000, 200_000);
  assert.equal(segs.length, 5);
  assert.deepEqual([segs[0].from, segs[0].to, segs[0].clock], [5_000, 40_000, '00:00'], 'sorted, and the first begins at the film start');
  assert.deepEqual([segs[1].from, segs[1].to, segs[1].clock], [40_000, 70_000, '00:35']);
  assert.deepEqual([segs[4].from, segs[4].to], [130_000, 200_000]);
});

test('focusIntervals: seconds since the start, neighbouring steps on one screen joined', () => {
  const segs = narrationSegments(N, 10_000, 200_000);
  const focus = focusIntervals(segs, 10_000);
  assert.deepEqual(focus.carol, [[0, 30]]);
  assert.deepEqual(focus.alice, [[30, 90]], 'two alice steps in a row are one interval');
  assert.deepEqual(focus.bob, [[90, 120]]);
  assert.deepEqual(focus.dave, [[120, 190]]);
});

test('thumbOrder and thumbIntervals: the other three in a fixed order, and every moment has exactly three thumbnails', () => {
  assert.deepEqual(thumbOrder('bob'), ['alice', 'carol', 'dave']);
  assert.deepEqual(thumbOrder('alice'), ['bob', 'carol', 'dave']);
  const segs = narrationSegments(N, 10_000, 200_000);
  const thumbs = thumbIntervals(segs, 10_000);
  // During Bob's step (90 to 120 s) alice is slot 0, carol slot 1, dave slot 2.
  const during = (iv: Array<[number, number]>): boolean => iv.some(([a, b]) => a <= 95 && b >= 115);
  assert.equal(during(thumbs.alice[0]), true);
  assert.equal(during(thumbs.carol[1]), true);
  assert.equal(during(thumbs.dave[2]), true);
  for (let t = 0.5; t < 190; t += 7) {
    const slots = SCREEN_ORDER.flatMap((s) => thumbs[s].map((iv, slot) => ({ s, slot, on: iv.some(([a, b]) => t >= a && t <= b) }))).filter((x) => x.on);
    assert.equal(slots.length, 3, `at ${t} s`);
    assert.deepEqual([...new Set(slots.map((x) => x.slot))].sort(), [0, 1, 2], 'one thumbnail per slot');
    const focusScreen = SCREEN_ORDER.find((s) => focusIntervals(segs, 10_000)[s].some(([a, b]) => t >= a && t <= b))!;
    assert.equal(slots.some((x) => x.s === focusScreen), false, 'the focused screen is not also a thumbnail');
  }
});

test('enableExpr: a sum of between() terms the overlay filter reads as true inside any interval; none is 0', () => {
  assert.equal(enableExpr([]), '0');
  assert.equal(enableExpr([[1, 2.5], [10, 12]]), 'between(t,1.000,2.500)+between(t,10.000,12.000)');
});

test('layouts: the grid is four cells and a caption bar in 2560x1440; the focus cut leaves room for three thumbnails beside the main screen', () => {
  assert.equal(GRID.cell.w * 2, GRID.width);
  assert.equal(GRID.cell.h * 2 + GRID.caption.h, GRID.height);
  assert.deepEqual(Object.keys(GRID.cells).sort(), [...SCREEN_ORDER].sort());
  assert.equal(FOCUS.main.h + FOCUS.caption.h, FOCUS.height);
  assert.equal(FOCUS.main.w + 10 <= FOCUS.thumb.x, true);
  const last = thumbPosition(2);
  assert.equal(last.y + FOCUS.thumb.h <= FOCUS.main.h, true, 'three thumbnails fit above the caption bar');
  assert.equal(last.x + FOCUS.thumb.w <= FOCUS.width, true);
});

test('panelLabel: name, role and platform', () => {
  assert.equal(panelLabel('alice'), 'Alice  ·  responder  ·  Claude Code in a terminal');
  assert.match(panelLabel('carol'), /incident commander/);
  assert.match(panelLabel('dave'), /viewer/);
  assert.match(panelLabel('bob'), /Claude desktop/);
});

test('wrapText: words wrap at the width, and a text longer than the lines allow ends in dots', () => {
  const width = (s: string): number => s.length * 10;
  assert.deepEqual(wrapText('one two three four', width, 90, 3), ['one two', 'three', 'four']);
  const cut = wrapText('aaa bbb ccc ddd eee fff ggg hhh', width, 80, 2);
  assert.equal(cut.length, 2);
  assert.equal(cut[1].endsWith('...'), true);
  assert.equal(wrapText('short', width, 500, 2).join(' '), 'short');
});
