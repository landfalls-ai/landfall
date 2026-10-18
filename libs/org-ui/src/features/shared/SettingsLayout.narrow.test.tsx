// SettingsLayout, narrow layout (specs/20261018-ui-overhaul, T029). Under 960px
// of the layout's own width the nav is one menu button naming the active
// section. String rendering cannot measure an element, so the measured width
// is faked here (a separate file because `jest.mock` is file-wide).
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let mockWidth = 800;
jest.mock('@landfall/warroom-ui', () => ({
  ...jest.requireActual('@landfall/warroom-ui'),
  useElementWidth: () => [React.createRef(), mockWidth],
}));

import { SettingsLayout, type SettingsNavGroup } from './SettingsLayout';

const groups: SettingsNavGroup[] = [
  { label: 'People and access', items: [{ id: 'members', label: 'Members', href: '/m' }, { id: 'security', label: 'Sign-in and SSO' }] },
  { label: 'Records', items: [{ id: 'audit', label: 'Audit log' }] },
];

describe('SettingsLayout (narrow)', () => {
  it('replaces the nav with one menu button showing the active section', () => {
    mockWidth = 800;
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="members">
        <div data-testid="body">section</div>
      </SettingsLayout>,
    );
    expect(html).toContain('sl-root--narrow');
    expect(html).not.toContain('<nav');
    expect(html).not.toContain('sl-group-label');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Members, change section"');
    expect(html).toContain('<span class="sl-menu-label">Members</span>');
    expect(html).toContain('▾');
    // closed: no menu list yet, but the section is still shown
    expect(html).not.toContain('role="menu"');
    expect(html).toContain('data-testid="body"');
  });

  it('names whichever section is active', () => {
    mockWidth = 959;
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="audit">
        <div>section</div>
      </SettingsLayout>,
    );
    expect(html).toContain('<span class="sl-menu-label">Audit log</span>');
  });

  it('stays wide at exactly 960px and when the width is not yet known (0)', () => {
    for (const w of [960, 1200, 0]) {
      mockWidth = w;
      const html = renderToStaticMarkup(
        <SettingsLayout groups={groups} active="members">
          <div>section</div>
        </SettingsLayout>,
      );
      expect(html).toContain('<nav');
      expect(html).not.toContain('sl-root--narrow');
    }
  });
});
