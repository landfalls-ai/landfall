// AuthBrandHeader.test.tsx — feature 102, T038.
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthBrandHeader } from './AuthBrandHeader';

describe('AuthBrandHeader', () => {
  it('renders Beacon, the animation, and the punchline', () => {
    const html = renderToStaticMarkup(<AuthBrandHeader />);
    expect(html).toContain('auth-brand-beacon');
    expect(html).toContain('pixel lighthouse mascot');
    expect(html).toContain('auth-brand-animation');
    expect(html).toContain('Every incident is a voyage.');
  });
});
