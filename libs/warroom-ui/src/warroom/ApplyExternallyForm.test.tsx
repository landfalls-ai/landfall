// ApplyExternallyForm.test.tsx — suggest-only remediation, 2026-09-28. The
// inline form that replaced `window.prompt`. String-render for the markup
// (this repo installs no jsdom); the submit rules are a pure function.
import { renderToStaticMarkup } from 'react-dom/server';
import { APPLIED_ACTION_MAX, APPLIED_NOTE_MAX, ApplyExternallyForm, validateAppliedRecord } from './ApplyExternallyForm';

describe('validateAppliedRecord', () => {
  it('requires what was done and trims both fields', () => {
    expect(validateAppliedRecord('  rolled back the deploy  ', '')).toEqual({ ok: true, record: { action: 'rolled back the deploy' } });
    expect(validateAppliedRecord('rolled back', '  ticket OPS-12 ')).toEqual({
      ok: true,
      record: { action: 'rolled back', note: 'ticket OPS-12' },
    });
  });

  it('refuses a blank "what was done", saying why', () => {
    const r = validateAppliedRecord('   ', 'a note alone');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/Say what was done/);
  });

  it('refuses fields past their limits', () => {
    expect(validateAppliedRecord('a'.repeat(APPLIED_ACTION_MAX + 1), '').ok).toBe(false);
    expect(validateAppliedRecord('a'.repeat(APPLIED_ACTION_MAX), '').ok).toBe(true);
    expect(validateAppliedRecord('x', 'n'.repeat(APPLIED_NOTE_MAX + 1)).ok).toBe(false);
  });

  it('keeps the limits the server enforces (@landfall/contracts)', () => {
    expect(APPLIED_ACTION_MAX).toBe(500);
    expect(APPLIED_NOTE_MAX).toBe(1000);
  });
});

describe('<ApplyExternallyForm>', () => {
  const html = renderToStaticMarkup(
    <ApplyExternallyForm suggestion="Roll the origin back" idPrefix="t" onSubmit={() => true} onDone={() => undefined} />,
  );

  it('is an inline form, not a dialog, named for the suggestion it records', () => {
    expect(html).toMatch(/^<form /);
    expect(html).toContain('aria-label="Record as applied outside Landfall: Roll the origin back"');
    expect(html).toContain('class="wr-card-edit-body wr-apply-form"');
  });

  it('asks what was done (required) and for an optional note, each labelled', () => {
    expect(html).toContain('<label class="wr-apply-form-label" for="t-action">What was done</label>');
    // Required in the room's own words, not the browser's native bubble.
    expect(html).toMatch(/<input id="t-action"[^>]*aria-required="true"/);
    expect(html).toMatch(/^<form [^>]*novalidate/i);
    expect(html).toContain('for="t-note"');
    expect(html).toContain('(optional)');
    expect(html).toMatch(/<textarea id="t-note"/);
  });

  it('records or cancels, in suggest-only words', () => {
    expect(html).toContain('>Record</button>');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('Record that this was applied outside Landfall');
    expect(html).not.toMatch(/Approve|Execute|Run now|—/);
  });
});
