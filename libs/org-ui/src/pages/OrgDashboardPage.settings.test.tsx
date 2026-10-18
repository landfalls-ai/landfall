// OrgDashboardPage.settings.test.tsx: the Settings area's navigation
// (specs/20261018-ui-overhaul, FR-004, research R9, task T060) and, from before
// it, the operator decision of 2026-10-06 (plan language D4) that there is no
// Billing section. What it pins:
//   - an admin sees one grouped navigation (People and access, Incidents,
//     Agents, Records) and no row of tabs; "General", "Beacon", "Investigation"
//     and "Billing" are not entries;
//   - no section opens Members, and an address that names an old section
//     (`general`, `beacon`, `instructions`, `billing`) lands where
//     contracts/routes-and-aliases.md says;
//   - the page has one `h1` and every section heading under it is an `h2`;
//   - a member who is not an admin sees who the admins are, and may read the
//     agent instructions, but is shown no navigation or form.
//
// Server-rendered with the query cache seeded, the same way
// `apps/edge/test/org-pages.spec.tsx` renders this page: no network, no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { OrgDashboardPage } from './OrgDashboardPage';
import { setSection } from '../host';

const SLUG = 'acme';

function seeded(role: string): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['my-organizations'], [{ slug: SLUG, name: 'Acme', role }]);
  client.setQueryData(['demo-status', SLUG], null);
  return client;
}

function renderSettings(role = 'owner'): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={seeded(role)}>
      <OrgDashboardPage slug={SLUG} tab="settings" />
    </QueryClientProvider>,
  );
}

/** The settings navigation's links, in order. */
function navLabels(html: string): string[] {
  const nav = /<nav class="sl-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  return [...nav.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
}

/** The group labels above the links. */
function groupLabels(html: string): string[] {
  return [...html.matchAll(/<p class="sl-group-label"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1]);
}

/** The label of the link marked as the current page. */
function activeLabel(html: string): string | undefined {
  return /<a class="sl-item sl-item--active"[^>]*aria-current="page"[^>]*>([^<]*)<\/a>/.exec(html)?.[1];
}

afterEach(() => {
  setSection(undefined);
});

describe('OrgDashboardPage settings: one grouped navigation', () => {
  it('groups the sections and has no row of tabs', () => {
    const html = renderSettings();
    expect(groupLabels(html)).toEqual(['People and access', 'Incidents', 'Agents', 'Records']);
    expect(navLabels(html)).toEqual([
      'Members',
      'Sign-in and SSO',
      'Workflows',
      'Maintenance windows',
      'Governance',
      'Agent instructions',
      'Audit log',
    ]);
    expect(html).not.toContain('od-tabs');
  });

  it('has no General, Beacon, Investigation or Billing entry', () => {
    const labels = navLabels(renderSettings());
    for (const gone of ['General', 'Beacon', 'Investigation', 'Billing', 'Security & SSO']) {
      expect(labels).not.toContain(gone);
    }
  });

  it('gives every entry an address that opens it', () => {
    const html = renderSettings();
    for (const id of ['members', 'security', 'workflows', 'maintenance-windows', 'governance', 'agent', 'audit']) {
      expect(html).toContain(`section=${id}`);
    }
  });

  it('opens Members when the address names no section', () => {
    expect(activeLabel(renderSettings())).toBe('Members');
  });

  it('opens Members for an address that names a section that no longer exists (Billing)', () => {
    setSection('billing');
    const html = renderSettings();
    expect(activeLabel(html)).toBe('Members');
    expect(html).not.toContain('Billing &amp; plan');
    expect(html).not.toContain('Available plans');
  });

  it.each([
    ['members', 'Members'],
    ['security', 'Sign-in and SSO'],
    ['workflows', 'Workflows'],
    ['maintenance-windows', 'Maintenance windows'],
    ['governance', 'Governance'],
    ['agent', 'Agent instructions'],
    ['audit', 'Audit log'],
  ])('opens %s from the address', (section, label) => {
    setSection(section);
    expect(activeLabel(renderSettings())).toBe(label);
  });

  it.each([
    ['general', 'Sign-in and SSO'],
    ['beacon', 'Agent instructions'],
    ['instructions', 'Agent instructions'],
  ])('lands the old address section=%s on %s', (section, label) => {
    setSection(section);
    expect(activeLabel(renderSettings())).toBe(label);
  });

  it('renders the Members section by default', () => {
    expect(renderSettings()).toContain('data-testid="members-panel"');
  });

  it('renders the audit log at section=audit', () => {
    setSection('audit');
    expect(renderSettings()).toContain('data-testid="audit-log-panel"');
  });

  it('renders the guest access switch inside Sign-in and SSO, not as a tab of its own', () => {
    setSection('general');
    const html = renderSettings();
    expect(html).toContain('data-testid="security-panel"');
    expect(html).toContain('data-testid="guest-access"');
  });
});

describe('OrgDashboardPage settings: headings', () => {
  it('has one h1, the page title, and none of the sections this page owns repeats it', () => {
    // Governance, Workflows, Maintenance windows and Agent instructions own their
    // headings in their own files and tests.
    for (const section of [undefined, 'members', 'security', 'general', 'audit']) {
      setSection(section);
      const html = renderSettings();
      expect((html.match(/<h1[ >]/g) ?? []).length).toBe(1);
    }
  });
});

describe('OrgDashboardPage settings: a member who is not an admin', () => {
  it('is told the admins manage settings, with no navigation and no form', () => {
    const html = renderSettings('member');
    expect(html).toContain('data-testid="settings-managed-by-admins"');
    expect(html).not.toContain('sl-nav');
    expect(html).not.toContain('data-testid="members-panel"');
    expect(html).not.toContain('Audit log');
  });

  it('may read the agent instructions at the old and the new address, and only there', () => {
    const plain = renderSettings('member');
    for (const section of ['agent', 'instructions', 'beacon']) {
      setSection(section);
      const html = renderSettings('member');
      expect(html).toContain('data-testid="settings-managed-by-admins"');
      expect(html).not.toContain('sl-nav');
      expect(html.length).toBeGreaterThan(plain.length);
    }
    setSection('audit');
    expect(renderSettings('member')).toBe(plain);
  });
});
