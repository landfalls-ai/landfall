// edge-widgets.test.ts - the pure parts of the edge-widgets story: the OCR text
// matcher, the AppleScript the desktop steps send, the widget bookkeeping and
// latency table, the cascade widget data against the real widget contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateWidgetData } from '@landfall/widget-catalog';
import { cascadeTopology, levelOf, pointsOf, zoneOfNat } from '../../local-harness/terminal/cascade';
import { ensureDesktopTools, ocrImage } from '../../local-harness/terminal/desktop/driver';
import { appleScriptString, keyAction, normalizeOcr, NOT_FRONTMOST, ocrMatches, pressScript, typeScript } from '../../local-harness/terminal/desktop/match';
import { measure } from '../../local-harness/terminal/measure';
import { consoleSide, findAgentWidget, recordFromEvent, sameTitle, widgetTable, widgetVerdict, type WidgetRecord } from '../../local-harness/terminal/widgets';

test('ocrMatches: the words of the tab, whatever the bullets and case around them', () => {
  const lines = ['Landfall • Wall', '• Shared wall', 'alice 2', 'Healthy origins', '• warning'];
  assert.equal(ocrMatches(lines, 'Shared wall'), true);
  assert.equal(ocrMatches(lines, 'healthy ORIGINS'), true);
  assert.equal(ocrMatches(lines, 'Route tables by NAT'), false);
});

test('ocrMatches: a short needle must match exactly, a long one may lose one word', () => {
  assert.equal(ocrMatches(['Landfall Wall'], 'Shared wall'), false, 'two words: "wall" alone is the wrong tab');
  // five of six words read, one dropped by the recognizer: still seen
  assert.equal(ocrMatches(['NAT packet drops gateway last minute'], 'NAT packet drops by gateway last minute'), true);
  // three of six: not seen
  assert.equal(ocrMatches(['NAT packet drops'], 'NAT packet drops by gateway last minute'), false);
  assert.equal(ocrMatches(['anything'], ''), false);
});

test('normalizeOcr: punctuation and case fold away', () => {
  assert.equal(normalizeOcr('  Checkout • pool-errors: 5xx!  '), 'checkout pool errors 5xx');
});

test('typeScript: the frontmost check sits in the same script, before any key, and Return is last', () => {
  const script = typeScript('/landfall wall "mine"', true);
  const lines = script.split('\n');
  const check = lines.findIndex((l) => l.includes(NOT_FRONTMOST));
  const keystroke = lines.findIndex((l) => l.includes('keystroke'));
  const ret = lines.findIndex((l) => l.includes('key code 36'));
  assert.ok(check >= 0 && check < keystroke && keystroke < ret, script);
  assert.ok(script.includes('is not "Claude"'));
  assert.ok(script.includes('keystroke "/landfall wall \\"mine\\""'));
  assert.equal(typeScript('x', false).includes('key code 36'), false);
});

test('pressScript / keyAction: named keys go by code, one character is typed, anything else is refused', () => {
  assert.deepEqual(keyAction('Return'), { code: 36 });
  assert.deepEqual(keyAction('Escape'), { code: 53 });
  assert.deepEqual(keyAction('5'), { char: '5' });
  assert.throws(() => keyAction('Cmd+Q'), /neither a named key/);
  assert.ok(pressScript('Return').includes(NOT_FRONTMOST));
  assert.ok(pressScript('5').includes('keystroke "5"'));
});

test('appleScriptString: backslashes and quotes are escaped', () => {
  assert.equal(appleScriptString('a\\b"c'), '"a\\\\b\\"c"');
});

test('findAgentWidget: the agent\'s own widget by label and title, newest first, nothing before the baseline', () => {
  const rows = [
    { seq: 4, type: 'edge.widget', payload: { title: 'Checkout pool errors', edgeAgentLabel: 'bob-claude-desktop' } },
    { seq: 6, type: 'edge.widget', payload: { title: 'Checkout pool errors.', edgeAgentLabel: 'bob-claude-desktop' } },
    { seq: 7, type: 'edge.widget', payload: { title: 'Checkout pool errors', edgeAgentLabel: 'alice-claude-code' } },
    { seq: 8, type: 'chat.message', payload: { title: 'Checkout pool errors', edgeAgentLabel: 'bob-claude-desktop' } },
  ];
  assert.equal(findAgentWidget(rows, { label: 'bob-claude-desktop', title: 'checkout pool errors', afterSeq: -1 })?.seq, 6);
  assert.equal(findAgentWidget(rows, { label: 'bob-claude-desktop', title: 'Checkout pool errors', afterSeq: 6 }), undefined);
  assert.equal(findAgentWidget(rows, { label: 'alice-claude-code', afterSeq: -1 })?.seq, 7);
  assert.equal(sameTitle('NAT bytes out.', 'nat bytes out'), true);
});

test('recordFromEvent: title, type, event and the server clock', () => {
  const rec = recordFromEvent('bob-log', 'bob', 'bob', 'agent: post_widget', { seq: 9, type: 'edge.widget', occurredAt: '2026-10-09T10:00:00.000Z', payload: { title: 'Checkout pool errors', widgetType: 'logView' } });
  assert.equal(rec.title, 'Checkout pool errors');
  assert.equal(rec.widgetType, 'logView');
  assert.equal(rec.appendedAt, Date.parse('2026-10-09T10:00:00.000Z'));
});

test('widgetTable: one row per widget with each edge\'s latency and a verdict', () => {
  const records: WidgetRecord[] = [
    { tag: 'a', title: 'NAT bytes out by zone', widgetType: 'chart', by: 'carol', where: 'main', via: 'API', seq: 5 },
    { tag: 'b', title: 'Checkout pool errors', widgetType: 'logView', by: 'bob', where: 'bob', via: 'agent: post_widget', seq: 9 },
    { tag: 'c', title: 'Never shown', widgetType: 'stat', by: 'alice', where: 'alice', via: 'agent', seq: 11 },
  ];
  const at = 1_000_000;
  const measures = [
    { ...measure('a term', 'alice', 'widget:a', at, at + 4200, 60_000), widget: 'a', edge: 'terminal' as const },
    { ...measure('a desk', 'bob', 'widget:a', at, at + 7900, 60_000), widget: 'a', edge: 'desktop' as const },
    { ...measure('b term', 'alice', 'widget:b', at, at + 2000, 60_000), widget: 'b', edge: 'terminal' as const },
    { ...measure('b desk', 'bob', 'widget:b', at, null, 60_000), widget: 'b', edge: 'desktop' as const },
  ];
  const table = widgetTable(records, measures).join('\n');
  assert.match(table, /\| NAT bytes out by zone \| carol \(API\) \| main \(shared wall\) \| 4\.2 s \| 7\.9 s \| pass \|/);
  assert.match(table, /\| Checkout pool errors \| bob \(agent: post_widget\) \| bob's sub-investigation \| 2\.0 s \| not seen in 60 s \| fail \|/);
  assert.match(table, /\| Never shown \| alice \(agent\) \| alice's sub-investigation \| not run \| not run \| n\/a \|/);
  assert.equal(widgetVerdict([]), 'n/a');
});

test('cascade helpers: zones, points and log levels', () => {
  assert.equal(zoneOfNat('nat-web-edge-1b'), 'us-east-1b');
  assert.equal(zoneOfNat('nat-0abc'), 'nat-0abc');
  const pts = pointsOf([200, '1970-01-01T00:01:40Z', 300], [2, 1, Number.NaN]);
  assert.deepEqual(pts.map((p) => p.v), [1, 2], 'oldest first, non-finite dropped');
  assert.equal(levelOf('connect ETIMEDOUT after 10000ms, attempt 3/3'), 'error');
  assert.equal(levelOf('retrying payment authorization'), 'warn');
  assert.equal(levelOf('charge ok'), 'info');
});

function assertValid(type: Parameters<typeof validateWidgetData>[0], data: unknown): void {
  const r = validateWidgetData(type, data);
  assert.equal(r.ok, true, r.ok ? '' : r.errors.join('; '));
}

test('the cascade topology and a chart/table/logView built the way the harness builds them satisfy the widget contracts', () => {
  const graph = cascadeTopology();
  assertValid('graph', graph);
  const chart = { series: [{ label: 'us-east-1a', unit: 'Bytes', points: pointsOf([100, 160], [10, 20]) }], markers: [{ t: '2026-10-09T10:00:00.000Z', label: 'network event starts', kind: 'event' }] };
  assertValid('chart', chart);
  const logs = { lines: [{ t: '2026-10-09T10:00:00.000Z', level: 'error', message: 'connect ETIMEDOUT' }] };
  assertValid('logView', logs);
  const table = { columns: [{ key: 'table', label: 'Route table', type: 'string' }], rows: [{ table: 'rtb-private-1a' }] };
  assertValid('table', table);
});

// The OCR helper itself, on a real desktop picture from the edge-components spec.
// macOS only (Vision, swiftc, sips); skipped elsewhere.
test('ocr.swift reads the Wall tab picture: "Shared wall" and "Healthy origins"', { skip: process.platform !== 'darwin' }, () => {
  const picture = join(__dirname, '..', '..', '..', '..', 'specs', '20261008-150000-edge-components', 'screenshots', 'console', 'desktop', 'tab-wall.webp');
  if (!existsSync(picture)) return;
  const dir = mkdtempSync(join(tmpdir(), 'lf-ocr-'));
  try {
    const tools = ensureDesktopTools(dir, () => undefined);
    const png = join(dir, 'tab-wall.png');
    execFileSync('sips', ['-s', 'format', 'png', picture, '--out', png], { stdio: 'pipe' });
    const lines = ocrImage(tools, png);
    assert.ok(ocrMatches(lines, 'Shared wall'), lines.join(' | '));
    assert.ok(ocrMatches(lines, 'Healthy origins'), lines.join(' | '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('consoleSide: the band\'s toast on the left does not count as the wall showing the widget', () => {
  // Rows copied from a live run (alice's terminal, run pair-1791555110566): the toast box on the
  // left, the console pane on the right.
  const screen = [
    '   ╭────────────────────────────╮│                                                                                  ✕ ',
    '   │ New on the wall: Payments  ││ Home │ Vote │ Context │ ▸ Wall │ People │ Timeline │ LB │ Incidents │ More         ',
    '▝▜█│ timeouts · by collab-carol ││◆ Checkout and catalog 5xx on E123ABC, every edge region  ● sev1  ● open  ● agent ✓ ',
    '                                 │Payments timeouts                                                                   ',
  ].join('\n');
  const side = consoleSide(screen);
  assert.equal(side.includes('New on the wall'), false);
  assert.equal(side.includes('timeouts · by'), false);
  assert.ok(side.includes('Payments timeouts'));
  assert.equal(consoleSide('no console here\nPayments timeouts'), 'no console here\nPayments timeouts');
});
