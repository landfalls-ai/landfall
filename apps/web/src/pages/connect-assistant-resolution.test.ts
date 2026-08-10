// connect-assistant-resolution.test.ts — feature 086, US1 (T010).
import { resolveOrgChoice } from './connect-assistant-resolution';

describe('resolveOrgChoice — the global connector address org picker', () => {
  it('uses the session pin directly, ignoring any memberships list entirely', () => {
    const pinned = { slug: 'acme', name: 'Acme' };
    expect(resolveOrgChoice(pinned, [])).toEqual({ kind: 'session-pinned', ...pinned });
    // Even with other memberships present, the pin wins outright — no picker.
    expect(resolveOrgChoice(pinned, [pinned, { slug: 'globex', name: 'Globex' }])).toEqual({
      kind: 'session-pinned',
      ...pinned,
    });
  });

  it('auto-selects the one organization when there is exactly one', () => {
    const only = { slug: 'acme', name: 'Acme' };
    expect(resolveOrgChoice(null, [only])).toEqual({ kind: 'auto', ...only });
  });

  it('requires a pick when there is more than one', () => {
    const orgs = [
      { slug: 'acme', name: 'Acme' },
      { slug: 'globex', name: 'Globex' },
      { slug: 'initech', name: 'Initech' },
    ];
    expect(resolveOrgChoice(null, orgs)).toEqual({ kind: 'picker', options: orgs });
  });

  it('shows the explicit empty state for zero memberships', () => {
    expect(resolveOrgChoice(null, [])).toEqual({ kind: 'none' });
  });

  it('never mutates the caller-supplied array', () => {
    const orgs = [
      { slug: 'acme', name: 'Acme' },
      { slug: 'globex', name: 'Globex' },
    ];
    const result = resolveOrgChoice(null, orgs);
    expect(result.kind === 'picker' && result.options).not.toBe(orgs);
  });
});
