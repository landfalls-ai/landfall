// ProviderLogo.test.tsx — the three things worth pinning: that each of the two
// mark shapes renders (simple-icons path data, and a file vendored from a
// holder's own asset), and that an UNmapped provider — a future one, the
// `mock` template adapter, or a brand whose holder forbids this use — degrades
// to the original letter monogram instead of rendering broken markup.
//
// AWS, Azure, Teams and Slack USED to be monogram cases here, pinned that way
// because each holder's published policy was read as forbidding this use. The
// product owner's 2026-08-19 nominative-fair-use determination (quoted in
// assets/brands/README.md) settled that the policies govern using a mark to
// represent Landfall, which this slot does not do. All four now have vendored
// marks, so they moved into the vendored-asset case below.
//
// The remaining monogram cases stay deliberate: `mock` is the template adapter
// rather than a brand, and an unknown id must degrade to a letter instead of
// rendering broken markup.
import { renderToStaticMarkup } from 'react-dom/server';
import { ProviderLogo } from './ProviderLogo';

const render = (id: string, name: string, large?: boolean): string =>
  renderToStaticMarkup(<ProviderLogo id={id} name={name} large={large} />);

describe('ProviderLogo', () => {
  it('renders the adopted simple-icons mark for a mapped provider', () => {
    const html = render('github', 'GitHub');
    expect(html).toContain('<svg');
    expect(html).toContain('aria-label="GitHub logo"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).not.toContain('>G</span>');
  });

  it('renders a vendored brand asset as an image, in its own colors', () => {
    const html = render('coralogix', 'Coralogix');
    expect(html).toContain('<img');
    expect(html).toContain('alt="Coralogix logo"');
    expect(html).toContain('class="integ-logo-mark"');
    // No recoloring: the luminance rule applies only to single-path data.
    expect(html).not.toContain('fill=');
    expect(html).not.toContain('>C</span>');
  });

  it.each([
    ['aws', 'AWS', 'Amazon Web Services'],
    ['azure', 'Microsoft Azure', 'Microsoft Azure'],
    ['slack', 'Slack', 'Slack'],
    ['teams', 'Microsoft Teams', 'Microsoft Teams'],
  ])('renders the vendored holder-published mark for %s', (id, name, title) => {
    const html = render(id, name);
    expect(html).toContain('<img');
    expect(html).toContain(`alt="${title} logo"`);
    // Never the monogram, and never recolored — these are used verbatim.
    expect(html).not.toContain(`>${name.charAt(0)}</span>`);
    expect(html).not.toContain('fill=');
  });

  it.each([
    ['mock', 'Mock Provider', 'M'],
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
