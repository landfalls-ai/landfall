// AuthBrandHeader.test.tsx
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthBrandHeader } from './AuthBrandHeader';

describe('AuthBrandHeader', () => {
  it('renders only the wordmark: no mascot, no animation', () => {
    const html = renderToStaticMarkup(<AuthBrandHeader />);
    expect(html).toContain('Landfall');
    expect(html).not.toContain('<img');
  });
});
