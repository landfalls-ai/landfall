// SettingsLayout (specs/20261018-ui-overhaul, T029). String rendering never
// measures an element, so these cover the wide layout; the narrow layout is
// covered in SettingsLayout.narrow.test.tsx with a measured width.
import { renderToStaticMarkup } from 'react-dom/server';
import { SETTINGS_NAV_COLLAPSE_PX, SettingsLayout, settingsMenuItems, type SettingsNavGroup } from './SettingsLayout';

const groups: SettingsNavGroup[] = [
  {
    label: 'People and access',
    items: [
      { id: 'members', label: 'Members', href: '/settings?section=members' },
      { id: 'security', label: 'Sign-in and SSO', href: '/settings?section=security' },
    ],
  },
  {
    label: 'Records',
    items: [{ id: 'audit', label: 'Audit log' }],
  },
];

const count = (html: string, needle: string): number => html.split(needle).length - 1;

describe('SettingsLayout (wide)', () => {
  it('renders every group label and every item inside a labelled nav', () => {
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="members">
        <div>section</div>
      </SettingsLayout>,
    );
    expect(html).toContain('<nav class="sl-nav" aria-label="Settings sections"');
    expect(html).toContain('>People and access<');
    expect(html).toContain('>Records<');
    expect(html).toContain('>Members<');
    expect(html).toContain('>Sign-in and SSO<');
    expect(html).toContain('>Audit log<');
    expect(count(html, 'class="sl-group-label"')).toBe(2);
    expect(html).not.toContain('aria-haspopup');
  });

  it('marks exactly the active item with aria-current="page"', () => {
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="security">
        <div>section</div>
      </SettingsLayout>,
    );
    expect(count(html, 'aria-current="page"')).toBe(1);
    expect(html).toMatch(/<a class="sl-item sl-item--active" href="\/settings\?section=security" aria-current="page">Sign-in and SSO<\/a>/);
    expect(html).toMatch(/<a class="sl-item" href="\/settings\?section=members">Members<\/a>/);
  });

  it('renders an item with an href as a link and one without as a button', () => {
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="audit">
        <div>section</div>
      </SettingsLayout>,
    );
    expect(html).toContain('href="/settings?section=members"');
    expect(html).toMatch(/<button type="button" class="sl-item sl-item--active" aria-current="page">Audit log<\/button>/);
  });

  it('renders the section content beside the nav', () => {
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="members">
        <div data-testid="body">section body</div>
      </SettingsLayout>,
    );
    expect(html.indexOf('</nav>')).toBeLessThan(html.indexOf('data-testid="body"'));
    expect(html).toContain('class="sl-root"');
    expect(html).not.toContain('sl-root--narrow');
  });

  it('keeps nothing active when the id matches no item', () => {
    const html = renderToStaticMarkup(
      <SettingsLayout groups={groups} active="nope">
        <div>section</div>
      </SettingsLayout>,
    );
    expect(html).not.toContain('aria-current');
  });
});

describe('settingsMenuItems', () => {
  it('flattens the groups in order with a rule between groups, not before the first', () => {
    const items = settingsMenuItems(groups, () => undefined);
    expect(items.map((i) => i.id)).toEqual(['members', 'security', 'audit']);
    expect(items.map((i) => Boolean(i.separatorBefore))).toEqual([false, false, true]);
  });

  it('reports the chosen item', () => {
    const chosen: string[] = [];
    settingsMenuItems(groups, (item) => chosen.push(item.id))[1].onSelect();
    expect(chosen).toEqual(['security']);
  });

  it('collapses under 960px', () => {
    expect(SETTINGS_NAV_COLLAPSE_PX).toBe(960);
  });
});
