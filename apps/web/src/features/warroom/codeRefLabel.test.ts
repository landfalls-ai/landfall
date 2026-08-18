// codeRefLabel.test.ts — feature 20260818 (T026): the pure label-formatting
// helper behind the source-control finding badge. The badge's own href is
// always the codeRef's `permalink` (pinned to a commit SHA — spec SC-003);
// this only covers what a reader sees before clicking it.
import { codeRefLabel } from './messageRenderers';

describe('codeRefLabel (feature 20260818, T026)', () => {
  it('owner/repo alone, when there is no path or PR number', () => {
    expect(codeRefLabel({ owner: 'acme', repo: 'checkout' })).toBe('acme/checkout');
  });

  it('includes the file path when present', () => {
    expect(codeRefLabel({ owner: 'acme', repo: 'checkout', path: 'src/payments.ts' })).toBe(
      'acme/checkout:src/payments.ts',
    );
  });

  it('a single line number renders as #L<n>', () => {
    expect(
      codeRefLabel({ owner: 'acme', repo: 'checkout', path: 'src/payments.ts', lineStart: 42 }),
    ).toBe('acme/checkout:src/payments.ts#L42');
  });

  it('a line RANGE renders as #L<start>-<end>', () => {
    expect(
      codeRefLabel({ owner: 'acme', repo: 'checkout', path: 'src/payments.ts', lineStart: 40, lineEnd: 55 }),
    ).toBe('acme/checkout:src/payments.ts#L40-55');
  });

  it('identical lineStart/lineEnd collapses to a single line, not a zero-width range', () => {
    expect(
      codeRefLabel({ owner: 'acme', repo: 'checkout', path: 'src/payments.ts', lineStart: 42, lineEnd: 42 }),
    ).toBe('acme/checkout:src/payments.ts#L42');
  });

  it('a PR number, with no path, renders as " #<n>"', () => {
    expect(codeRefLabel({ owner: 'acme', repo: 'checkout', pullRequestNumber: 128 })).toBe('acme/checkout #128');
  });

  it('a path takes precedence over a PR number if somehow both are present', () => {
    expect(
      codeRefLabel({ owner: 'acme', repo: 'checkout', path: 'src/payments.ts', pullRequestNumber: 128 }),
    ).toBe('acme/checkout:src/payments.ts');
  });
});
