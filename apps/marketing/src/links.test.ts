// links.test.ts: the walkthrough mailto carries the visit's campaign code
// when there is a valid one (landing review D6), and the app links compose
// their query parameters with the URL API.
import { WALKTHROUGH_SUBJECT, walkthroughMailto, withSearchParam } from './links';

function subjectOf(mailto: string): string {
  const query = mailto.slice(mailto.indexOf('?') + 1);
  return new URLSearchParams(query).get('subject') ?? '';
}

describe('walkthroughMailto', () => {
  it('uses the fixed subject when the visit has no campaign', () => {
    const href = walkthroughMailto('jhonny@landfalls.ai');
    expect(href.startsWith('mailto:jhonny@landfalls.ai?subject=')).toBe(true);
    expect(subjectOf(href)).toBe(WALKTHROUGH_SUBJECT);
    expect(WALKTHROUGH_SUBJECT).toBe('Landfall walkthrough');
  });

  it('adds a valid campaign code in parentheses', () => {
    const href = walkthroughMailto('jhonny@landfalls.ai', {
      utm_campaign: 'poc1-rd-sre-a',
      utm_source: 'reddit',
    });
    expect(subjectOf(href)).toBe('Landfall walkthrough (poc1-rd-sre-a)');
    expect(href).toBe(
      'mailto:jhonny@landfalls.ai?subject=Landfall%20walkthrough%20(poc1-rd-sre-a)',
    );
  });

  it('ignores an invalid campaign code', () => {
    expect(subjectOf(walkthroughMailto('a@b.c', { utm_campaign: 'Spring Sale!' }))).toBe(
      WALKTHROUGH_SUBJECT,
    );
    expect(
      subjectOf(
        walkthroughMailto('a@b.c', { utm_campaign: '0f8fad5b-d9cb-469f-a165-70867728950e' }),
      ),
    ).toBe(WALKTHROUGH_SUBJECT);
  });

  it('only ever uses utm_campaign for the code', () => {
    expect(subjectOf(walkthroughMailto('a@b.c', { utm_content: 'a-img1' }))).toBe(
      WALKTHROUGH_SUBJECT,
    );
  });
});

describe('withSearchParam', () => {
  it('adds a parameter to an absolute URL', () => {
    expect(withSearchParam('https://app.landfalls.ai', 'start', 'create')).toBe(
      'https://app.landfalls.ai/?start=create',
    );
  });

  it('keeps parameters already there', () => {
    expect(withSearchParam('https://app.landfalls.ai/?a=1', 'start', 'create')).toBe(
      'https://app.landfalls.ai/?a=1&start=create',
    );
  });

  it('falls back to concatenation for a value that is not an absolute URL', () => {
    expect(withSearchParam('/app', 'start', 'create')).toBe('/app?start=create');
    expect(withSearchParam('/app?x=1', 'start', 'create')).toBe('/app?x=1&start=create');
  });
});
