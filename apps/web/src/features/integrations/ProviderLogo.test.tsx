// ProviderLogo.test.tsx — the two things worth pinning: that a mapped brand
// renders its adopted mark, and that an UNmapped one (a future provider, the
// `mock` template adapter, or any brand simple-icons cannot carry for
// licensing reasons) degrades to the original letter monogram instead of
// rendering broken markup.
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderLogo } from './ProviderLogo';

const render = (id: string, name: string, large?: boolean): string =>
  renderToStaticMarkup(<ProviderLogo id={id} name={name} large={large} />);

describe('ProviderLogo', () => {
  it('renders the adopted brand mark for a mapped provider', () => {
    const html = render('github', 'GitHub');
    expect(html).toContain('<svg');
    expect(html).toContain('aria-label="GitHub logo"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).not.toContain('>G</span>');
  });

  it.each([
    ['mock', 'Mock Provider', 'M'],
    ['aws', 'AWS', 'A'],
    ['slack', 'Slack', 'S'],
    ['some-future-provider', 'Zeta', 'Z'],
  ])('falls back to the letter monogram for %s', (id, name, letter) => {
    const html = render(id, name);
    expect(html).toBe(`<span class="integ-logo">${letter}</span>`);
  });

  it('keeps the existing slot classes in both sizes', () => {
    expect(render('datadog', 'Datadog')).toContain('class="integ-logo"');
    expect(render('datadog', 'Datadog', true)).toContain('class="integ-logo integ-logo--lg"');
  });

  it('uses a brand color when it reads on both themes, currentColor when it would not', () => {
    // Datadog purple (#632CA6) sits in the legible band; GitHub's #181717 is
    // near-black and would vanish on the dark card.
    expect(render('datadog', 'Datadog')).toContain('fill="#632CA6"');
    expect(render('github', 'GitHub')).toContain('fill="currentColor"');
  });
});
