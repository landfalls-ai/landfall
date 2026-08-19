// code-finding-widget-events.spec.ts — feature 20260819 follow-up. Pure
// builder, no NestJS DI — bare unit test.
import { buildCodeFindingWidgetEvents } from './code-finding-widget-events';

const CODE_REF = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 41, permalink: 'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L41' };
const SNIPPET = { lines: ['const x = 1;'], startLine: 41 };

describe('buildCodeFindingWidgetEvents', () => {
  it('builds a widgetId from the finding seq, requested + executed payloads with status rendered', () => {
    const evs = buildCodeFindingWidgetEvents(7, CODE_REF, SNIPPET);

    expect(evs).not.toBeNull();
    expect(evs!.widgetId).toBe('w-codefinding-7');
    expect(evs!.requested).toEqual({ widgetId: 'w-codefinding-7', widgetType: 'codeFinding', title: 'acme/checkout:src/checkout.ts' });
    expect(evs!.executed).toEqual({
      widgetId: 'w-codefinding-7',
      type: 'codeFinding',
      status: 'rendered',
      data: { codeRef: CODE_REF, snippet: SNIPPET, findingSeq: 7 },
    });
  });

  it('title omits the path suffix when codeRef has no path (a PR-level finding, not a file one)', () => {
    const evs = buildCodeFindingWidgetEvents(3, { ...CODE_REF, path: undefined }, SNIPPET);
    expect(evs!.requested.title).toBe('acme/checkout');
  });

  it('returns null (no widget, not a broken one) for a malformed snippet', () => {
    expect(buildCodeFindingWidgetEvents(1, CODE_REF, {})).toBeNull();
    expect(buildCodeFindingWidgetEvents(1, CODE_REF, { lines: 'not-an-array', startLine: 1 })).toBeNull();
    expect(buildCodeFindingWidgetEvents(1, CODE_REF, { lines: [], startLine: 'not-a-number' })).toBeNull();
  });

  it('different finding seqs produce different, non-colliding widgetIds', () => {
    expect(buildCodeFindingWidgetEvents(1, CODE_REF, SNIPPET)!.widgetId).not.toBe(buildCodeFindingWidgetEvents(2, CODE_REF, SNIPPET)!.widgetId);
  });
});
