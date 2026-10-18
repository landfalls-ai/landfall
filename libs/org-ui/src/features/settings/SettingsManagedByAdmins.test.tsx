// SettingsManagedByAdmins.test.tsx: what a member sees at Settings is one sentence
// with the admins' names and the way to Your settings, and no list of what the
// settings hold (specs/20261018-ui-overhaul, T068). Server-rendered, cache seeded.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { MAX_ADMIN_NAMES, SettingsManagedByAdmins, adminNamesPhrase } from './SettingsManagedByAdmins';

const SLUG = 'acme';

function render(admins: Array<{ displayName: string }> | null, orgName?: string): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (admins) client.setQueryData(['org-admins', SLUG], admins);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SettingsManagedByAdmins slug={SLUG} orgName={orgName} />
    </QueryClientProvider>,
  );
}

const text = (html: string): string => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");

describe('adminNamesPhrase', () => {
  it('lists up to three names and then counts the rest', () => {
    expect(MAX_ADMIN_NAMES).toBe(3);
    expect(adminNamesPhrase(['Ada'])).toEqual(['Ada']);
    expect(adminNamesPhrase(['Ada', 'Grace', 'Linus'])).toEqual(['Ada', 'Grace', 'Linus']);
    expect(adminNamesPhrase(['Ada', 'Grace', 'Linus', 'Zed'])).toEqual(['Ada', 'Grace', 'Linus', '1 other']);
    expect(adminNamesPhrase(['a', 'b', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', '2 others']);
    expect(adminNamesPhrase([])).toEqual([]);
  });
});

describe('SettingsManagedByAdmins', () => {
  it('names the admins and the organization in one sentence', () => {
    const html = render([{ displayName: 'Ada Example' }, { displayName: 'Grace Example' }], 'Acme');
    expect(text(html)).toContain('Settings for Acme are managed by Ada Example and Grace Example.');
    expect(html).toContain('data-testid="settings-managed-by-admins"');
  });

  it('links to Your settings', () => {
    const html = render([{ displayName: 'Ada Example' }]);
    expect(html).toMatch(/<a href="[^"]*me=1[^"]*">Your settings<\/a>/);
  });

  it('falls back to the slug and to "its admins" before the names are known', () => {
    expect(text(render(null))).toContain('Settings for acme are managed by its admins.');
  });

  it('counts the admins past three', () => {
    const html = render(['Ada', 'Grace', 'Linus', 'Zed', 'Ida'].map((displayName) => ({ displayName })));
    expect(text(html)).toContain('managed by Ada, Grace, Linus and 2 others.');
  });

  it('is short: one paragraph, no list of settings areas, no heading', () => {
    const html = render([{ displayName: 'Ada Example' }], 'Acme');
    expect((html.match(/<p /g) ?? []).length).toBe(1);
    expect(html).not.toMatch(/<h[1-6]/);
    for (const gone of ['governance', 'workflows', 'audit log', "Beacon's instructions", 'integrations']) {
      expect(text(html).toLowerCase()).not.toContain(gone.toLowerCase());
    }
    expect(text(html).split(/\s+/).length).toBeLessThanOrEqual(30);
  });
});
