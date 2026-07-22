// widget-contracts.spec.ts — the hybrid-canvas contract suite (US3: T033-T035).
//
// Proves: valid data for each widget type passes; contract-invalid data is
// rejected (and, composed with the self-debug loop, routed to a retry); and the
// closed contracts foreclose smuggling arbitrary fields / markup toward the
// renderer.

import {
  runSelfDebug,
  shapeWidgetData,
  validateWidgetData,
  type CodeGenerator,
  type ExecutionResult,
  type GeneratedCode,
  type ModuleManifest,
  type WidgetIntent,
} from '../src';

describe('US3 — hybrid canvas data contracts', () => {
  it('T033: shaped data for chart/stat/logView passes its typed contract', () => {
    for (const type of ['chart', 'stat', 'logView', 'table', 'timeline'] as const) {
      const data = shapeWidgetData(type, [5, 0, 7, 3]);
      expect(validateWidgetData(type, data)).toEqual({ ok: true, errors: [] });
    }
  });

  it('T034: contract-invalid data is rejected', () => {
    // non-finite number
    expect(validateWidgetData('stat', { value: Number.NaN }).ok).toBe(false);
    // wrong shape
    expect(validateWidgetData('chart', { series: 'not-an-array' }).ok).toBe(false);
    // missing required field
    expect(validateWidgetData('logView', { lines: [{ level: 'info' }] }).ok).toBe(false);
    // unknown widget type
    expect(validateWidgetData('iframe', {}).ok).toBe(false);
  });

  it('T035: closed contracts reject smuggled/extra fields (no markup path to the renderer)', () => {
    // a module trying to attach an html/script field is rejected — the field can
    // never reach a render shell.
    const r = validateWidgetData('stat', { value: 1, html: '<img src=x onerror=alert(1)>' });
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('unexpected key "html"');
    // string fields are permitted but are rendered as text by the shells; the
    // contract does not interpret them as markup.
    const ok = validateWidgetData('logView', { lines: [{ message: '<b>not bold</b>' }] });
    expect(ok.ok).toBe(true);
  });

  it('T037: a contract-invalid render result is routed into the self-debug loop', async () => {
    // A generator that "improves" across attempts; render returns contract-invalid
    // on the first module and ok on the second — the loop must retry and succeed.
    let built = 0;
    const generator: CodeGenerator = {
      // eslint-disable-next-line @typescript-eslint/require-await
      async generate(_intent: WidgetIntent): Promise<GeneratedCode> {
        return { name: `attempt-${++built}`, wat: '(module)' };
      },
    };
    const build = async (code: GeneratedCode): Promise<ModuleManifest> =>
      ({ moduleId: code.name, hash: 'sha256:x', scope: { tenantId: 't', sources: [], operations: [], resources: [] }, exports: [], signedBy: 'test', createdAt: '', sig: 'x' });
    const render = async (moduleId: string): Promise<ExecutionResult> => {
      const series = moduleId === 'attempt-1' ? [Number.NaN] : [1, 2, 3];
      const data = shapeWidgetData('chart', series);
      const v = validateWidgetData('chart', data);
      if (!v.ok) {
        return { outcome: 'error', error: { kind: 'contract-invalid', message: v.errors[0] }, provenance: { moduleId, hash: '', pluginCalls: [] }, resourceUsage: { wallMs: 0 } };
      }
      return { outcome: 'ok', data: { series }, provenance: { moduleId, hash: '', pluginCalls: [] }, resourceUsage: { wallMs: 0 } };
    };

    const session = await runSelfDebug({ type: 'chart', question: 'q' }, { generator, build, render, maxAttempts: 3, totalBudgetMs: 10_000 });
    expect(session.finalOutcome).toBe('produced');
    expect(session.attempts[0]).toMatchObject({ outcome: 'error' });
    expect(session.attempts[0].error).toContain('finite number');
    expect(session.attempts.at(-1)).toMatchObject({ outcome: 'ok' });
  });
});
