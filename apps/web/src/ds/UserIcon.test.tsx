// Feature 031 US3 (web) — the connected-user icon shows derived initials (never
// a raw id) and hides itself when the user is unresolved (FR-013/FR-018).
import { renderToStaticMarkup } from 'react-dom/server';
import { UserIcon } from './UserIcon';

describe('UserIcon', () => {
  it('renders the initials, never a raw id', () => {
    const html = renderToStaticMarkup(<UserIcon initials="AL" name="Ada Lovelace" />);
    expect(html).toContain('AL');
    expect(html).toContain('ds-usericon');
    expect(html).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  it('renders nothing when there are no initials (unresolved user)', () => {
    const html = renderToStaticMarkup(<UserIcon initials="" />);
    expect(html).toBe('');
  });
});
