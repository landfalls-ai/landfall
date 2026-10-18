// settingsSections.test.ts: which section an address opens, and the groups the
// navigation shows (specs/20261018-ui-overhaul, T060, contracts/routes-and-aliases.md).
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_ALIASES,
  resolveSettingsSection,
  settingsGroups,
  settingsSectionLabel,
} from './settingsSections';

describe('resolveSettingsSection', () => {
  it('opens Members when there is no section', () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe('members');
    expect(resolveSettingsSection(undefined)).toBe('members');
    expect(resolveSettingsSection(null)).toBe('members');
    expect(resolveSettingsSection('')).toBe('members');
  });

  it('keeps a current section as it is', () => {
    for (const id of ['members', 'security', 'workflows', 'maintenance-windows', 'governance', 'agent', 'audit']) {
      expect(resolveSettingsSection(id)).toBe(id);
    }
  });

  it('sends the old names where the alias table says', () => {
    expect(resolveSettingsSection('general')).toBe('security');
    expect(resolveSettingsSection('beacon')).toBe('agent');
    expect(resolveSettingsSection('instructions')).toBe('agent');
    expect(Object.keys(SETTINGS_ALIASES).sort()).toEqual(['beacon', 'general', 'instructions']);
  });

  it('opens Members for a retired or unknown section', () => {
    expect(resolveSettingsSection('billing')).toBe('members');
    expect(resolveSettingsSection('nope')).toBe('members');
  });

  it('does not read inherited object keys as aliases', () => {
    expect(resolveSettingsSection('constructor')).toBe('members');
    expect(resolveSettingsSection('toString')).toBe('members');
  });
});

describe('settingsGroups', () => {
  const groups = settingsGroups((section) => `/settings?section=${section}`);

  it('has the four groups in order', () => {
    expect(groups.map((g) => g.label)).toEqual(['People and access', 'Incidents', 'Agents', 'Records']);
  });

  it('lists the sections of each group in order', () => {
    expect(groups.map((g) => g.items.map((i) => i.label))).toEqual([
      ['Members', 'Sign-in and SSO'],
      ['Workflows', 'Maintenance windows', 'Governance'],
      ['Agent instructions'],
      ['Audit log'],
    ]);
  });

  it('gives each item the address the host builds for its id', () => {
    const items = groups.flatMap((g) => g.items);
    expect(items).toHaveLength(7);
    for (const item of items) expect(item.href).toBe(`/settings?section=${item.id}`);
  });

  it('names a section by its label', () => {
    expect(settingsSectionLabel('security')).toBe('Sign-in and SSO');
    expect(settingsSectionLabel('agent')).toBe('Agent instructions');
  });
});
